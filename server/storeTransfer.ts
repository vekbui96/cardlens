import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { bindersJson, bindersTable } from "./binderStore.ts";
import { collectionJson, collectionTable } from "./collectionStore.ts";
import { metricsJson, metricsTable, type MetricsDays } from "./metricsStore.ts";
import { sharesJson, sharesTable, type Share } from "./shareStore.ts";
import { openStoreDb, readMeta, vacuumInto, writeMeta } from "./sqlite.ts";
import { readStoreFile, writeFileAtomic } from "./storeFile.ts";
import {
  jsonFileStorage,
  sqliteTableStorage,
  type JsonCodec,
  type StorageLoad,
  type TableCodec,
} from "./storeStorage.ts";
import type { StorePaths } from "./stores.ts";
import { valueHistoryJson, valueHistoryTable, type ValueRow } from "./valueHistory.ts";
import type { Binder } from "../src/models/binderLayout.ts";
import { binderStamp, isLiveBinder, mergeBinders } from "../src/storage/binders.ts";
import {
  isLive,
  mergePrintings,
  printingKey,
  rowStamp,
  TOMBSTONE_TTL_MS,
  type OwnedPrinting,
} from "../src/storage/printings.ts";

/**
 * JSON <-> SQLite for the cutover (phase3/cardlens-sqlite.md): a one-shot import, a verify that
 * compares the two record by record, an export back to JSON (the rollback), and the backup
 * snapshot (`VACUUM INTO`). Every path is explicit; nothing here has a default under
 * D:\services\data, and the CLI refuses to write there without `--live`.
 */

export const STORE_FILES = {
  collection: "collection.json",
  binders: "binders.json",
  shares: "shares.json",
  metrics: "metrics.json",
  valueHistory: "value-history.json",
} as const;

export type StoreName = keyof typeof STORE_FILES;
export const STORE_NAMES = Object.keys(STORE_FILES) as StoreName[];

/** The five store files in one data folder, plus the database path. */
export function pathsIn(dataDir: string, db = join(dataDir, "cardlens.db")): StorePaths {
  return {
    collection: join(dataDir, STORE_FILES.collection),
    binders: join(dataDir, STORE_FILES.binders),
    shares: join(dataDir, STORE_FILES.shares),
    metrics: join(dataDir, STORE_FILES.metrics),
    valueHistory: join(dataDir, STORE_FILES.valueHistory),
    db,
  };
}

// Method syntax on purpose: a Spec<OwnedPrinting[]> is then usable as a Spec<unknown> without casts.
interface Spec<T> {
  json: JsonCodec<T>;
  table: TableCodec<T>;
  empty(): T;
  count(v: T): number;
  /** What the JSON store holds after its next write (duplicate keys collapsed); see verify. */
  normalize(v: T): T;
}

const collectionSpec: Spec<OwnedPrinting[]> = {
  json: collectionJson,
  table: collectionTable,
  empty: () => [],
  count: (v) => v.length,
  normalize: (v) => mergePrintings(v),
};
const bindersSpec: Spec<Binder[]> = {
  json: bindersJson,
  table: bindersTable,
  empty: () => [],
  count: (v) => v.length,
  normalize: (v) => mergeBinders(v),
};
const sharesSpec: Spec<Share[]> = {
  json: sharesJson,
  table: sharesTable,
  empty: () => [],
  count: (v) => v.length,
  // The share store keys a Map by id: a later duplicate replaces the value in the first one's place.
  normalize: (v) => [...new Map(v.map((s) => [s.id, s])).values()],
};
const metricsSpec: Spec<MetricsDays> = {
  json: metricsJson,
  table: metricsTable,
  empty: () => ({}),
  count: (v) => Object.keys(v).length,
  normalize: (v) => v,
};
const valueHistorySpec: Spec<ValueRow[]> = {
  json: valueHistoryJson,
  table: valueHistoryTable,
  empty: () => [],
  count: (v) => v.length,
  normalize: (v) => v,
};

const SPECS: { [K in StoreName]: Spec<unknown> } = {
  collection: collectionSpec,
  binders: bindersSpec,
  shares: sharesSpec,
  metrics: metricsSpec,
  valueHistory: valueHistorySpec,
};

function pathOf(paths: StorePaths, name: StoreName): string {
  return paths[name];
}

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** Rows in the file before parsing, or null when it is not an array (metrics: days). */
function rawCount(file: string, name: StoreName): number | null {
  const read = readStoreFile(file);
  if (read.kind !== "ok") return null;
  const v = read.value as Record<string, unknown> | unknown[] | null;
  if (Array.isArray(v)) return v.length;
  if (name === "metrics" && v && typeof v === "object") {
    const days = (v as { days?: unknown }).days;
    return days && typeof days === "object" ? Object.keys(days).length : 0;
  }
  if (name === "valueHistory" && v && typeof v === "object") {
    const rows = (v as { rows?: unknown }).rows;
    return Array.isArray(rows) ? rows.length : null;
  }
  return null;
}

/** The JSON store's view of one file, exactly as the server would load it. */
function loadJson(paths: StorePaths, name: StoreName): StorageLoad<unknown> {
  return jsonFileStorage(pathOf(paths, name), SPECS[name].json).load();
}

export interface StoreImportReport {
  store: StoreName;
  file: string;
  present: boolean;
  /** Rows (days for metrics) in the file before validation. */
  raw: number | null;
  /** Rows the server's own parser keeps. */
  parsed: number;
  /** Duplicate keys merged by the store's rule before import (the JSON store does this on its next write). */
  collapsed: number;
  imported: number;
  sha256: string | null;
}

export class TransferError extends Error {}

/**
 * Import the five JSON stores into a NEW database. Refuses an existing database; writes to
 * `<db>.importing` first and renames it into place only when every store imported, so a
 * failed import leaves nothing behind. A corrupt store aborts the whole import.
 */
export function importJson(paths: StorePaths, now = Date.now()): StoreImportReport[] {
  if (existsSync(paths.db)) throw new TransferError(`${paths.db} already exists; refusing to import over it`);
  const tmp = `${paths.db}.importing`;
  for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) rmSync(f, { force: true });

  const reports: StoreImportReport[] = [];
  const values = new Map<StoreName, unknown>();
  for (const name of STORE_NAMES) {
    const file = pathOf(paths, name);
    const read = loadJson(paths, name);
    if (read.kind === "corrupt") throw new TransferError(`${file} is ${read.reason}; nothing imported`);
    const spec = SPECS[name];
    const parsed = read.kind === "ok" ? read.value : spec.empty();
    const value = spec.normalize(parsed);
    values.set(name, value);
    reports.push({
      store: name,
      file,
      present: read.kind === "ok",
      raw: read.kind === "ok" ? rawCount(file, name) : null,
      parsed: spec.count(parsed),
      collapsed: spec.count(parsed) - spec.count(value),
      imported: spec.count(value),
      sha256: read.kind === "ok" ? sha256(file) : null,
    });
  }

  const handle = openStoreDb(tmp, { create: true });
  if (!handle.ok) throw new TransferError(`cannot create ${tmp}: ${handle.reason}`);
  try {
    for (const name of STORE_NAMES) {
      sqliteTableStorage(handle, SPECS[name].table).save(values.get(name));
    }
    const meta: Record<string, string> = { imported_at: new Date(now).toISOString() };
    for (const r of reports) {
      meta[`source.${r.store}`] = r.present ? basename(r.file) : "missing";
      if (r.sha256) meta[`sha256.${r.store}`] = r.sha256;
      meta[`count.${r.store}`] = String(r.imported);
    }
    writeMeta(handle.db, meta);
    handle.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch (err) {
    handle.db.close();
    for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) rmSync(f, { force: true });
    throw err;
  }
  handle.db.close();
  for (const f of [`${tmp}-wal`, `${tmp}-shm`]) rmSync(f, { force: true });
  renameSync(tmp, paths.db);
  return reports;
}

export interface StoreVerifyReport {
  store: StoreName;
  json: number;
  sqlite: number;
  /** Duplicate keys in the JSON view that the store's rule collapses (the import did the same). */
  collapsed: number;
  /** Rows the JSON file holds that the server's parser drops (it would drop them on load too). */
  droppedByParser: number;
  differences: string[];
  stats: Record<string, number>;
}

const MAX_LISTED = 20;

function keyed(name: StoreName, value: unknown): { key: string; text: string }[] {
  return SPECS[name].table.rows(value).map((r) => ({ key: r.key, text: JSON.stringify(r.doc) }));
}

/** Record-by-record: same keys, same order, same row JSON (field order included). */
function compareRecords(name: StoreName, jsonValue: unknown, sqliteValue: unknown, out: string[]): void {
  const a = keyed(name, jsonValue);
  const b = keyed(name, sqliteValue);
  const bByKey = new Map(b.map((r) => [r.key, r.text]));
  const aKeys = new Set(a.map((r) => r.key));
  let listed = 0;
  const note = (msg: string) => {
    if (listed++ < MAX_LISTED) out.push(msg);
  };
  let missing = 0;
  let changed = 0;
  for (const r of a) {
    const other = bByKey.get(r.key);
    if (other === undefined) {
      missing++;
      note(`${name}: ${r.key} is in JSON, not in SQLite`);
    } else if (other !== r.text) {
      changed++;
      note(`${name}: ${r.key} differs: json ${r.text.slice(0, 200)} / sqlite ${other.slice(0, 200)}`);
    }
  }
  const extra = b.filter((r) => !aKeys.has(r.key));
  for (const r of extra) note(`${name}: ${r.key} is in SQLite, not in JSON`);
  if (missing === 0 && changed === 0 && extra.length === 0) {
    const order = a.findIndex((r, i) => b[i]?.key !== r.key);
    if (order >= 0) out.push(`${name}: same rows, different order from position ${order}`);
  } else if (listed > MAX_LISTED) {
    out.push(`${name}: ${missing} missing, ${extra.length} extra, ${changed} changed in all`);
  }
}

/**
 * The derived columns must say what the doc says, and a watermark query on them must return
 * exactly the rows the store's own `since()` filter returns (strictly greater, by rowStamp).
 */
function checkCollectionColumns(
  db: DatabaseSync,
  rows: OwnedPrinting[],
  out: string[],
): Record<string, number> {
  const cols = db.prepare("SELECT key, stamp, live, at, deleted_at FROM collection ORDER BY seq").all() as {
    key: string;
    stamp: number;
    live: number;
    at: number;
    deleted_at: number | null;
  }[];
  const byKey = new Map(rows.map((r) => [printingKey(r.cardId, r.finish, r.game), r]));
  let bad = 0;
  for (const c of cols) {
    const r = byKey.get(c.key);
    if (!r) continue;
    if (
      c.stamp !== rowStamp(r) ||
      c.live !== (isLive(r) ? 1 : 0) ||
      c.at !== r.at ||
      c.deleted_at !== (r.deletedAt ?? null)
    ) {
      if (bad++ < MAX_LISTED) out.push(`collection: derived columns of ${c.key} disagree with its doc`);
    }
  }
  const probes = watermarkProbes(rows.map(rowStamp));
  const q = db.prepare("SELECT key FROM collection WHERE stamp > ? ORDER BY seq");
  let probeFails = 0;
  for (const ts of probes) {
    const want = rows.filter((r) => rowStamp(r) > ts).map((r) => printingKey(r.cardId, r.finish, r.game));
    const got = (q.all(ts) as { key: string }[]).map((r) => r.key);
    if (want.join("\n") !== got.join("\n")) {
      if (probeFails++ < MAX_LISTED)
        out.push(`collection: since(${ts}) gives ${want.length} rows from JSON, ${got.length} from SQLite`);
    }
  }
  return { watermarkProbes: probes.length, derivedColumnMismatches: bad, watermarkMismatches: probeFails };
}

function checkBinderColumns(db: DatabaseSync, binders: Binder[], out: string[]): Record<string, number> {
  const cols = db.prepare("SELECT key, stamp, live FROM binders ORDER BY seq").all() as {
    key: string;
    stamp: number;
    live: number;
  }[];
  const byId = new Map(binders.map((b) => [b.id, b]));
  let bad = 0;
  for (const c of cols) {
    const b = byId.get(c.key);
    if (b && (c.stamp !== binderStamp(b) || c.live !== (isLiveBinder(b) ? 1 : 0))) {
      if (bad++ < MAX_LISTED) out.push(`binders: derived columns of ${c.key} disagree with its doc`);
    }
  }
  const probes = watermarkProbes(binders.map(binderStamp));
  const q = db.prepare("SELECT key FROM binders WHERE stamp > ? ORDER BY seq");
  let probeFails = 0;
  for (const ts of probes) {
    const want = binders.filter((b) => binderStamp(b) > ts).map((b) => b.id);
    const got = (q.all(ts) as { key: string }[]).map((r) => r.key);
    if (want.join("\n") !== got.join("\n")) {
      if (probeFails++ < MAX_LISTED)
        out.push(`binders: since(${ts}) gives ${want.length} from JSON, ${got.length} from SQLite`);
    }
  }
  return { watermarkProbes: probes.length, derivedColumnMismatches: bad, watermarkMismatches: probeFails };
}

/** 0, every distinct stamp (or 400 spread across them), each also minus one ms, and past the newest. */
export function watermarkProbes(stamps: number[]): number[] {
  const distinct = [...new Set(stamps)].sort((x, y) => x - y);
  const step = Math.max(1, Math.ceil(distinct.length / 400));
  const picked = distinct.filter((_, i) => i % step === 0 || i === distinct.length - 1);
  const probes = new Set<number>([0]);
  for (const s of picked) {
    probes.add(s);
    probes.add(s - 1);
  }
  if (distinct.length) probes.add((distinct[distinct.length - 1] as number) + 1);
  return [...probes].sort((x, y) => x - y);
}

/**
 * Compare the JSON stores with the database, record by record. The JSON side is what the
 * server would hold after loading the files (its own parsers) and collapsing duplicate keys by
 * the store's rule, which the JSON store itself does on its next write; both adjustments are
 * reported, not hidden. Any difference in rows, order, tombstones, derived columns or
 * watermark answers is listed; `ok` is false then.
 */
export function verifyStores(
  paths: StorePaths,
  now = Date.now(),
): { ok: boolean; stores: StoreVerifyReport[] } {
  const handle = openStoreDb(paths.db, { readOnly: true });
  if (!handle.ok) throw new TransferError(`cannot open ${paths.db}: ${handle.reason}`);
  try {
    const stores: StoreVerifyReport[] = [];
    for (const name of STORE_NAMES) {
      const spec = SPECS[name];
      const file = pathOf(paths, name);
      const differences: string[] = [];
      const jsonRead = loadJson(paths, name);
      const sqlRead = sqliteTableStorage(handle, spec.table).load();
      if (jsonRead.kind === "corrupt") differences.push(`${name}: JSON is ${jsonRead.reason}`);
      if (sqlRead.kind !== "ok")
        differences.push(`${name}: SQLite is ${sqlRead.kind === "corrupt" ? sqlRead.reason : "missing"}`);
      const parsed = jsonRead.kind === "ok" ? jsonRead.value : spec.empty();
      const jsonValue = spec.normalize(parsed);
      const sqlValue = sqlRead.kind === "ok" ? sqlRead.value : spec.empty();
      compareRecords(name, jsonValue, sqlValue, differences);
      const raw = jsonRead.kind === "ok" ? rawCount(file, name) : null;
      let stats: Record<string, number> = {};
      if (name === "collection") {
        const rows = sqlValue as OwnedPrinting[];
        const jrows = jsonValue as OwnedPrinting[];
        const tomb = (rs: OwnedPrinting[]) => rs.filter((r) => !isLive(r)).length;
        if (tomb(rows) !== tomb(jrows))
          differences.push(`collection: ${tomb(jrows)} tombstones in JSON, ${tomb(rows)} in SQLite`);
        stats = {
          live: rows.filter(isLive).length,
          tombstones: tomb(rows),
          excluded: rows.filter((r) => isLive(r) && r.excluded).length,
          withNumber: rows.filter((r) => r.number !== undefined).length,
          tombstonesPastTtl: rows.filter((r) => !isLive(r) && now - (r.deletedAt ?? 0) >= TOMBSTONE_TTL_MS)
            .length,
          maxStamp: rows.reduce((m, r) => Math.max(m, rowStamp(r)), 0),
          ...checkCollectionColumns(handle.db, jrows, differences),
        };
      } else if (name === "binders") {
        const bs = sqlValue as Binder[];
        const jbs = jsonValue as Binder[];
        const tomb = (b: Binder[]) => b.filter((x) => !isLiveBinder(x)).length;
        if (tomb(bs) !== tomb(jbs))
          differences.push(`binders: ${tomb(jbs)} tombstones in JSON, ${tomb(bs)} in SQLite`);
        stats = {
          live: bs.filter(isLiveBinder).length,
          tombstones: tomb(bs),
          maxStamp: bs.reduce((m, b) => Math.max(m, binderStamp(b)), 0),
          ...checkBinderColumns(handle.db, jbs, differences),
        };
      } else if (name === "shares") {
        const ss = sqlValue as { revokedAt?: number }[];
        stats = {
          live: ss.filter((s) => s.revokedAt === undefined).length,
          revoked: ss.filter((s) => s.revokedAt !== undefined).length,
        };
      }
      stores.push({
        store: name,
        json: spec.count(jsonValue),
        sqlite: spec.count(sqlValue),
        collapsed: spec.count(parsed) - spec.count(jsonValue),
        droppedByParser: raw === null ? 0 : Math.max(0, raw - spec.count(parsed)),
        differences,
        stats,
      });
    }
    return { ok: stores.every((s) => s.differences.length === 0), stores };
  } finally {
    handle.db.close();
  }
}

export interface StoreExportReport {
  store: StoreName;
  file: string;
  rows: number;
  /** Left out: missing at import and still empty, so exporting would invent a file. */
  skipped: boolean;
}

/**
 * Write the database back out as the five JSON files, byte-for-byte in the format the JSON
 * stores write (temp, fsync, rename). Refuses to replace an existing file unless `overwrite`.
 */
export function exportJson(
  dbPath: string,
  outDir: string,
  opts: { overwrite?: boolean } = {},
): StoreExportReport[] {
  const handle = openStoreDb(dbPath, { readOnly: true });
  if (!handle.ok) throw new TransferError(`cannot open ${dbPath}: ${handle.reason}`);
  try {
    const meta = readMeta(handle.db);
    const values = new Map<StoreName, unknown>();
    for (const name of STORE_NAMES) {
      const read = sqliteTableStorage(handle, SPECS[name].table).load();
      if (read.kind !== "ok") {
        throw new TransferError(
          `${name} in ${dbPath} is ${read.kind === "corrupt" ? read.reason : "missing"}`,
        );
      }
      values.set(name, read.value);
    }
    const out = pathsIn(outDir);
    const plan = STORE_NAMES.map((name) => {
      const value = values.get(name);
      const rows = SPECS[name].count(value);
      return {
        name,
        file: pathOf(out, name),
        value,
        rows,
        skipped: meta[`source.${name}`] === "missing" && rows === 0,
      };
    });
    if (!opts.overwrite) {
      const clash = plan.filter((p) => !p.skipped && existsSync(p.file)).map((p) => p.file);
      if (clash.length) throw new TransferError(`refusing to overwrite ${clash.join(", ")} (pass overwrite)`);
    }
    for (const p of plan) if (!p.skipped) writeFileAtomic(p.file, SPECS[p.name].json.serialize(p.value));
    return plan.map((p) => ({ store: p.name, file: p.file, rows: p.rows, skipped: p.skipped }));
  } finally {
    handle.db.close();
  }
}

/**
 * The backup snapshot: `VACUUM INTO` a new file (a consistent copy even while the service
 * writes), then open the copy and check it. Refuses an existing target.
 */
export function backupDb(dbPath: string, target: string): { bytes: number; meta: Record<string, string> } {
  if (existsSync(target)) throw new TransferError(`${target} already exists`);
  const handle = openStoreDb(dbPath, { readOnly: true });
  if (!handle.ok) throw new TransferError(`cannot open ${dbPath}: ${handle.reason}`);
  try {
    vacuumInto(handle.db, target);
  } finally {
    handle.db.close();
  }
  const copy = openStoreDb(target, { readOnly: true });
  if (!copy.ok) throw new TransferError(`snapshot ${target} does not open: ${copy.reason}`);
  const meta = readMeta(copy.db);
  copy.db.close();
  return { bytes: statSync(target).size, meta };
}
