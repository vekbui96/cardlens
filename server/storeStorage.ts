import type { SQLInputValue } from "node:sqlite";
import type { StoreDb } from "./sqlite.ts";
import { readStoreFile, writeFileAtomic } from "./storeFile.ts";

/**
 * Where a store keeps its durable copy: a JSON file (today, the default) or a SQLite table
 * (`CARDLENS_STORE=sqlite`). Each store class keeps ALL of its logic (merge, prune, share reuse,
 * value-history upsert, metrics add) and only hands its whole state to `save`. That is what
 * makes the two backends behave identically: the convergence rules run once, in one place,
 * and the backend only decides how the result reaches the disk.
 */
export type StorageLoad<T> =
  { kind: "missing" } | { kind: "ok"; value: T } | { kind: "corrupt"; reason: string };

export interface StoreStorage<T> {
  /** For log lines: the file path, or `db#table`. */
  readonly label: string;
  /** Never throws, never modifies anything. */
  load(): StorageLoad<T>;
  /** All or nothing: throws on failure, and the durable copy is then unchanged. */
  save(value: T): void;
  /**
   * True when another process committed to the durable copy since the last load (SQLite's
   * `data_version`). The store then reloads before answering. Always false for a JSON file,
   * which only this process writes. It matters once the public/owner split puts two processes
   * on one database.
   */
  changed(): boolean;
}

// ---------------------------------------------------------------- JSON file

export interface JsonCodec<T> {
  /** The parsed file to a value, through the store's own validators. */
  parse(raw: unknown): StorageLoad<T>;
  /** Byte-for-byte what the JSON store has always written. */
  serialize(value: T): string;
}

/**
 * The JSON file store, unchanged: corrupt-safe read (storeFile.ts), temp, fsync, rename.
 * `refuse` makes every load corrupt with that reason (the split-brain guard in stores.ts).
 */
export function jsonFileStorage<T>(
  filePath: string,
  codec: JsonCodec<T>,
  refuse: string | null = null,
): StoreStorage<T> {
  return {
    label: filePath,
    load() {
      if (refuse) return { kind: "corrupt", reason: refuse };
      const read = readStoreFile(filePath);
      if (read.kind !== "ok") return read;
      return codec.parse(read.value);
    },
    save(value) {
      if (refuse) throw new Error(refuse);
      writeFileAtomic(filePath, codec.serialize(value));
    },
    changed: () => false,
  };
}

// ---------------------------------------------------------------- SQLite table

export interface TableRow {
  key: string;
  /** The row exactly as the store holds it; stored as JSON. */
  doc: unknown;
  /** Derived columns, named as in `TableCodec.columns`. */
  columns: Record<string, SQLInputValue>;
}

export interface TableCodec<T> {
  table: string;
  /** Derived columns beyond key, seq and doc. */
  columns: readonly string[];
  /** The value as keyed rows, in the store's order. Keys must be unique. */
  rows(value: T): TableRow[];
  /** The stored docs (in order) back to a value, through the same validators as the JSON read. */
  fromDocs(docs: unknown[]): StorageLoad<T>;
}

interface Stored {
  seq: number;
  text: string;
}

/**
 * One store in one table. `save` writes only what changed (deleted keys, new rows, changed
 * docs) in a single `BEGIN IMMEDIATE` transaction, so a merge of five rows into 2,400 writes
 * five rows, and a failure leaves the table as it was.
 *
 * Order is kept in `seq`. The stores only ever keep existing rows in place and append new ones
 * (Map and merge order), so new keys get `max(seq) + 1` and nothing else moves; anything else
 * (value history gaining an older day) renumbers the table, which is small.
 */
export function sqliteTableStorage<T>(handle: StoreDb, codec: TableCodec<T>): StoreStorage<T> {
  const label = `${handle.path}#${codec.table}`;
  let last = new Map<string, Stored>();
  let version: number | null = null;
  const cols = ["key", "seq", "doc", ...codec.columns];

  function dataVersion(): number | null {
    if (!handle.ok) return null;
    const row = handle.db.prepare("PRAGMA data_version").get() as { data_version: number };
    return Number(row.data_version);
  }

  return {
    label,
    load() {
      if (!handle.ok) return { kind: "corrupt", reason: handle.reason };
      // Version BEFORE the rows: a commit by the other process between the two then reads as
      // unseen and the next request reloads. Read after, it would be marked seen while the
      // rows predate it, and the reader would serve them until the next write (#416).
      const seenVersion = dataVersion();
      let rows: Record<string, unknown>[];
      try {
        rows = handle.db.prepare(`SELECT key, seq, doc FROM ${codec.table} ORDER BY seq, key`).all();
      } catch (err) {
        return {
          kind: "corrupt",
          reason: `unreadable (${err instanceof Error ? err.message : String(err)})`,
        };
      }
      const docs: unknown[] = [];
      const seen = new Map<string, Stored>();
      for (const row of rows) {
        const { key, seq, doc } = row;
        if (typeof key !== "string" || typeof doc !== "string" || typeof seq !== "number") {
          return { kind: "corrupt", reason: `row with a bad key, seq or doc in ${codec.table}` };
        }
        try {
          docs.push(JSON.parse(doc) as unknown);
        } catch {
          return { kind: "corrupt", reason: `row ${JSON.stringify(key.slice(0, 80))} is not JSON` };
        }
        seen.set(key, { seq, text: doc });
      }
      last = seen;
      version = seenVersion;
      return codec.fromDocs(docs);
    },
    save(value) {
      if (!handle.ok) throw new Error(handle.reason);
      const db = handle.db;
      const rows = codec.rows(value).map((r) => ({ ...r, text: JSON.stringify(r.doc) }));
      const keys = new Set<string>();
      for (const r of rows) {
        if (keys.has(r.key)) throw new Error(`duplicate key ${JSON.stringify(r.key)} in ${codec.table}`);
        keys.add(r.key);
      }

      // Append mode when every existing key keeps its relative order and new keys only follow.
      let append = true;
      let prev = -Infinity;
      let sawNew = false;
      for (const r of rows) {
        const had = last.get(r.key);
        if (!had) sawNew = true;
        else if (sawNew || had.seq <= prev) {
          append = false;
          break;
        } else prev = had.seq;
      }
      let maxSeq = -1;
      for (const s of last.values()) maxSeq = Math.max(maxSeq, s.seq);
      const next = new Map<string, Stored>();
      rows.forEach((r, i) => {
        const had = last.get(r.key);
        const seq = append ? (had ? had.seq : ++maxSeq) : i;
        next.set(r.key, { seq, text: r.text });
      });

      const del = db.prepare(`DELETE FROM ${codec.table} WHERE key = ?`);
      const put = db.prepare(
        `INSERT OR REPLACE INTO ${codec.table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
      );
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const key of last.keys()) if (!next.has(key)) del.run(key);
        for (const r of rows) {
          const want = next.get(r.key) as Stored;
          const had = last.get(r.key);
          if (had && had.seq === want.seq && had.text === want.text) continue;
          put.run(r.key, want.seq, want.text, ...codec.columns.map((c) => r.columns[c] ?? null));
        }
        db.exec("COMMIT");
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // no transaction left to roll back; the original error is the one to report
        }
        throw err;
      }
      last = next;
      version = dataVersion();
    },
    changed() {
      if (!handle.ok || version === null) return false;
      return dataVersion() !== version;
    },
  };
}

/**
 * Parse an array of untrusted rows the way every array store reads (storeFile.ts): invalid
 * rows dropped alone; corrupt when not an array, or when a non-empty array has no valid row.
 */
export function parseRows<R>(raw: unknown, parse: (row: unknown) => R | null): StorageLoad<R[]> {
  if (!Array.isArray(raw)) return { kind: "corrupt", reason: "not an array" };
  const rows = raw.flatMap((r) => parse(r) ?? []);
  if (raw.length > 0 && rows.length === 0) {
    return { kind: "corrupt", reason: `none of ${raw.length} rows is valid` };
  }
  return { kind: "ok", value: rows };
}
