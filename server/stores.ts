import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { BinderStore, bindersJson, bindersTable } from "./binderStore.ts";
import { CollectionStore, collectionJson, collectionTable } from "./collectionStore.ts";
import { MetricsStore, metricsJson, metricsTable } from "./metricsStore.ts";
import { ShareStore, sharesJson, sharesTable } from "./shareStore.ts";
import { openStoreDb, type StoreDb } from "./sqlite.ts";
import { jsonFileStorage, sqliteTableStorage } from "./storeStorage.ts";
import { ValueHistoryStore, valueHistoryJson, valueHistoryTable } from "./valueHistory.ts";

/**
 * Which backend holds the irreplaceable stores: `CARDLENS_STORE=json|sqlite`, default json.
 *
 * Design: plans/2026-12-02-server-architecture/phase3/cardlens-sqlite.md. The switch is made
 * only by the cutover script (import, verify, set the flag, restart, check, or roll back).
 * Caches (printings, sealed, catalog-*) and binder images stay files under both: they are
 * rebuildable or binary.
 */
export type StoreBackend = "json" | "sqlite";

/** The flag. Anything but json/sqlite throws: a typo must not quietly pick a backend. */
export function storeBackend(raw: string | undefined = process.env.CARDLENS_STORE): StoreBackend {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "" || v === "json") return "json";
  if (v === "sqlite") return "sqlite";
  throw new Error(`CARDLENS_STORE must be "json" or "sqlite", not ${JSON.stringify(raw)}`);
}

export interface StorePaths {
  collection: string;
  binders: string;
  shares: string;
  metrics: string;
  valueHistory: string;
  /** The SQLite file. Default: cardlens.db beside collection.json. */
  db: string;
}

export function defaultDbPath(collectionFile: string): string {
  return process.env.CARDLENS_DB ?? join(dirname(collectionFile), "cardlens.db");
}

/**
 * The split-brain guard. Once the stores are cut over, cardlens.db is the truth and the JSON
 * files are a stale snapshot. Booting on JSON then would serve that snapshot, and every device
 * whose watermark is past it would never re-push the difference. So on the json backend a
 * cardlens.db beside the data refuses the irreplaceable stores (503, health fails) until the
 * rollback has exported it back to JSON and moved it aside.
 */
export function splitBrainReason(dbPath: string): string | null {
  return existsSync(dbPath)
    ? `${dbPath} exists, so the stores were cut over to SQLite; ` +
        "export it back to JSON and move it aside (the cutover script's rollback) before running on JSON"
    : null;
}

export interface Stores {
  collection: CollectionStore;
  binders: BinderStore;
  shares: ShareStore;
  metrics: MetricsStore;
  valueHistory: ValueHistoryStore;
}

/** All five stores on one SQLite connection. */
export function sqliteStores(db: StoreDb): Stores {
  return {
    collection: new CollectionStore(sqliteTableStorage(db, collectionTable)),
    binders: new BinderStore(sqliteTableStorage(db, bindersTable)),
    shares: new ShareStore(sqliteTableStorage(db, sharesTable)),
    metrics: new MetricsStore(sqliteTableStorage(db, metricsTable)),
    valueHistory: new ValueHistoryStore(sqliteTableStorage(db, valueHistoryTable)),
  };
}

/** All five stores on their JSON files (read only by the constructors). */
export function jsonStores(paths: StorePaths): Stores {
  return {
    collection: new CollectionStore(jsonFileStorage(paths.collection, collectionJson)),
    binders: new BinderStore(jsonFileStorage(paths.binders, bindersJson)),
    shares: new ShareStore(jsonFileStorage(paths.shares, sharesJson)),
    metrics: new MetricsStore(jsonFileStorage(paths.metrics, metricsJson)),
    valueHistory: new ValueHistoryStore(jsonFileStorage(paths.valueHistory, valueHistoryJson)),
  };
}

/**
 * The stores createApp uses by default.
 *
 * json: each store is built on demand from its file, exactly as before (`new CollectionStore(
 * COLLECTION_FILE)` and so on), plus the split-brain guard. sqlite: one connection, opened
 * once, all five stores on it; a missing or unusable database refuses every store rather than
 * starting empty.
 */
export function defaultStoreFactory(
  paths: StorePaths,
  backend: StoreBackend,
  opts: { readOnly?: boolean } = {},
): <K extends keyof Stores>(name: K) => Stores[K] {
  if (opts.readOnly && backend !== "sqlite") throw new Error("read-only stores need the sqlite backend");
  if (backend === "json") {
    const build: { [K in keyof Stores]: (refuse: string | null) => Stores[K] } = {
      collection: (refuse) => new CollectionStore(jsonFileStorage(paths.collection, collectionJson, refuse)),
      binders: (refuse) => new BinderStore(jsonFileStorage(paths.binders, bindersJson, refuse)),
      shares: (refuse) => new ShareStore(jsonFileStorage(paths.shares, sharesJson, refuse)),
      metrics: () => new MetricsStore(jsonFileStorage(paths.metrics, metricsJson)),
      valueHistory: () => new ValueHistoryStore(jsonFileStorage(paths.valueHistory, valueHistoryJson)),
    };
    return (name) => build[name](splitBrainReason(paths.db));
  }
  let opened: Stores | null = null;
  const mode = opts.readOnly ? " (read-only)" : "";
  return (name) => {
    if (!opened) {
      // Read-only (the public role): no migrations, no WAL/synchronous pragmas, and an
      // authorizer that refuses every write (sqlite.ts). A store write then throws.
      const db = opts.readOnly
        ? openStoreDb(paths.db, { readOnly: true, denyWrites: true })
        : openStoreDb(paths.db);
      console.log(
        db.ok
          ? `[cardlens] stores: sqlite at ${paths.db}${mode}`
          : `[cardlens] stores: sqlite at ${paths.db}${mode} is unusable: ${db.reason}`,
      );
      opened = sqliteStores(db);
    }
    return opened[name];
  };
}
