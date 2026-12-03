import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import type * as NodeSqlite from "node:sqlite";
import type { DatabaseSync } from "node:sqlite";

/**
 * The SQLite file behind `CARDLENS_STORE=sqlite` (docs: plans/2026-12-02-server-architecture/
 * phase3/cardlens-sqlite.md). The Commons pattern: `node:sqlite`, WAL, append-only migrations
 * counted by `PRAGMA user_version`. No native module, so no build toolchain on the box.
 *
 * Loaded lazily through `require`: the JSON backend (the default) never loads `node:sqlite`
 * at all, and Vitest 2 (vite-node) strips the `node:` prefix of an `import`, which breaks this
 * prefix-only builtin.
 */
const require = createRequire(import.meta.url);
let loaded: typeof NodeSqlite | null = null;
function nodeSqlite(): typeof NodeSqlite {
  loaded ??= require("node:sqlite") as typeof NodeSqlite;
  return loaded;
}

/**
 * Schema, applied in order; `user_version` counts how many have run. APPEND ONLY: never edit
 * or reorder a migration once it has shipped.
 *
 * Every store table has the same three columns plus derived ones:
 * - `key`: the store's identity (the OR-Set key, the binder or share id, the day);
 * - `seq`: the row's position in the store's order, so a read gives back the exact array the
 *   JSON store held (and an export is the same file);
 * - `doc`: the row exactly as the store holds it, as JSON. The row parsers stay the one
 *   whitelist: a new optional field needs no migration, and cannot be dropped by a column list
 *   that forgot it (the bug class `optionalRowFields` exists for).
 * The derived columns (stamps, liveness) are for queries and the verify tool; they are written
 * from the doc on every save and never read back into a row.
 */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE collection (
     key        TEXT PRIMARY KEY,
     seq        INTEGER NOT NULL,
     doc        TEXT NOT NULL,
     card_id    TEXT NOT NULL,
     set_id     TEXT NOT NULL,
     finish     TEXT NOT NULL,
     game       TEXT NOT NULL,
     at         REAL NOT NULL,
     deleted_at REAL,
     stamp      REAL NOT NULL,
     live       INTEGER NOT NULL
   ) WITHOUT ROWID;
   CREATE INDEX collection_seq ON collection (seq);
   CREATE INDEX collection_stamp ON collection (stamp);
   CREATE TABLE binders (
     key        TEXT PRIMARY KEY,
     seq        INTEGER NOT NULL,
     doc        TEXT NOT NULL,
     updated_at REAL NOT NULL,
     deleted_at REAL,
     stamp      REAL NOT NULL,
     live       INTEGER NOT NULL
   ) WITHOUT ROWID;
   CREATE INDEX binders_seq ON binders (seq);
   CREATE INDEX binders_stamp ON binders (stamp);
   CREATE TABLE shares (
     key        TEXT PRIMARY KEY,
     seq        INTEGER NOT NULL,
     doc        TEXT NOT NULL,
     kind       TEXT NOT NULL,
     subject    TEXT NOT NULL,
     created_at REAL NOT NULL,
     revoked_at REAL
   ) WITHOUT ROWID;
   CREATE TABLE metrics_days (
     key TEXT PRIMARY KEY,
     seq INTEGER NOT NULL,
     doc TEXT NOT NULL
   ) WITHOUT ROWID;
   CREATE TABLE value_history (
     key TEXT PRIMARY KEY,
     seq INTEGER NOT NULL,
     doc TEXT NOT NULL
   ) WITHOUT ROWID;
   CREATE TABLE store_meta (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL
   ) WITHOUT ROWID;`,
];

export type StoreDb =
  { ok: true; db: DatabaseSync; path: string } | { ok: false; reason: string; path: string };

function scalar(db: DatabaseSync, sql: string): unknown {
  const row = db.prepare(sql).get() as Record<string, unknown> | undefined;
  return row ? Object.values(row)[0] : undefined;
}

export function schemaVersion(db: DatabaseSync): number {
  return Number(scalar(db, "PRAGMA user_version"));
}

/** Runs the migrations this database has not seen, each in its own transaction. */
export function migrate(db: DatabaseSync): number {
  for (let i = schemaVersion(db); i < MIGRATIONS.length; i++) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(MIGRATIONS[i] as string);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return schemaVersion(db);
}

/**
 * Open the store database. Never throws: a database that cannot be used comes back as
 * `{ ok: false, reason }`, and every store on it then refuses (503, health fails) exactly like
 * a corrupt JSON file does today.
 *
 * - **Missing is refused unless `create`.** At boot a missing database must not quietly become
 *   an empty one: devices only re-push rows stamped after their watermark, so an empty store
 *   would lose everything they already pushed. Only the import tool creates.
 * - `quick_check` must pass, and a schema newer than this code is refused, not downgraded.
 * - `synchronous = FULL`: each commit is on disk before the route answers, the same promise
 *   the JSON stores' fsync-then-rename gives.
 */
export function openStoreDb(path: string, opts: { create?: boolean; readOnly?: boolean } = {}): StoreDb {
  if (path !== ":memory:" && !existsSync(path)) {
    if (!opts.create || opts.readOnly) return { ok: false, reason: "missing database file", path };
    mkdirSync(dirname(path), { recursive: true });
  }
  let db: DatabaseSync | null = null;
  try {
    db = new (nodeSqlite().DatabaseSync)(path, { readOnly: Boolean(opts.readOnly) });
    db.exec("PRAGMA busy_timeout = 5000");
    if (!opts.readOnly) {
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = FULL");
    }
    const check = String(scalar(db, "PRAGMA quick_check"));
    if (check !== "ok") throw new Error(`quick_check: ${check.slice(0, 200)}`);
    const version = schemaVersion(db);
    if (version > MIGRATIONS.length) {
      throw new Error(`schema version ${version} is newer than this code (${MIGRATIONS.length})`);
    }
    if (opts.readOnly) {
      if (version < MIGRATIONS.length) throw new Error(`schema version ${version} is not migrated`);
    } else {
      migrate(db);
    }
    return { ok: true, db, path };
  } catch (err) {
    try {
      db?.close();
    } catch {
      // closing a half-open handle; the reason below is what matters
    }
    return {
      ok: false,
      reason: `unusable database (${err instanceof Error ? err.message : String(err)})`,
      path,
    };
  }
}

/** `store_meta` read and write: where the data came from, when it was imported. */
export function readMeta(db: DatabaseSync): Record<string, string> {
  const rows = db.prepare("SELECT key, value FROM store_meta ORDER BY key").all() as {
    key: string;
    value: string;
  }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function writeMeta(db: DatabaseSync, entries: Record<string, string>): void {
  const put = db.prepare("INSERT OR REPLACE INTO store_meta (key, value) VALUES (?, ?)");
  for (const [k, v] of Object.entries(entries)) put.run(k, v);
}

/** `VACUUM INTO`: a consistent, compacted copy of a live database (the backup snapshot). */
export function vacuumInto(db: DatabaseSync, target: string): void {
  db.prepare("VACUUM INTO ?").run(target);
}
