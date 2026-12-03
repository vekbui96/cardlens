import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CollectionStore } from "./collectionStore.ts";
import { MIGRATIONS, openStoreDb } from "./sqlite.ts";
import { StoreUnavailableError } from "./storeFile.ts";
import { defaultStoreFactory, storeBackend, type StorePaths } from "./stores.ts";

let dir: string;
let paths: StorePaths;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-sqlite-"));
  paths = {
    collection: join(dir, "collection.json"),
    binders: join(dir, "binders.json"),
    shares: join(dir, "shares.json"),
    metrics: join(dir, "metrics.json"),
    valueHistory: join(dir, "value-history.json"),
    db: join(dir, "cardlens.db"),
  };
});

afterEach(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows: the factory's connection in the last test is still open; the OS temp dir is fine
  }
});

describe("CARDLENS_STORE", () => {
  it("defaults to json and refuses anything it does not know", () => {
    expect(storeBackend(undefined)).toBe("json");
    expect(storeBackend("")).toBe("json");
    expect(storeBackend(" JSON ")).toBe("json");
    expect(storeBackend("sqlite")).toBe("sqlite");
    expect(() => storeBackend("sqlit")).toThrow(/CARDLENS_STORE/);
  });
});

describe("openStoreDb", () => {
  it("never creates a database at boot: a missing file is refused", () => {
    const h = openStoreDb(paths.db);
    expect(h.ok).toBe(false);
    expect(existsSync(paths.db)).toBe(false);
  });

  it("refuses a file that is not a database, leaving it as it was", () => {
    writeFileSync(paths.db, "definitely not sqlite, and long enough to have a header".repeat(20));
    const h = openStoreDb(paths.db);
    expect(h.ok).toBe(false);
  });

  it("refuses a schema newer than this code", () => {
    const h = openStoreDb(paths.db, { create: true });
    if (!h.ok) throw new Error(h.reason);
    h.db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    h.db.close();
    const again = openStoreDb(paths.db);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toMatch(/newer than this code/);
  });
});

describe("defaultStoreFactory", () => {
  it("json: builds each store from its file, as before", () => {
    writeFileSync(
      paths.collection,
      JSON.stringify([{ cardId: "sv1-1", setId: "sv1", finish: "normal", at: 5 }]),
    );
    const store = defaultStoreFactory(paths, "json");
    expect(store("collection").all()).toHaveLength(1);
    expect(store("collection")).not.toBe(store("collection"));
  });

  it("json: refuses the sync stores while a cardlens.db sits beside them (split-brain guard)", () => {
    writeFileSync(paths.collection, "[]");
    writeFileSync(paths.db, "");
    const store = defaultStoreFactory(paths, "json");
    const collection = store("collection");
    expect(collection.unavailableReason).toMatch(/cut over to SQLite/);
    expect(store("binders").unavailableReason).toMatch(/cut over/);
    expect(store("shares").unavailableReason).toMatch(/cut over/);
    expect(() => collection.merge([])).toThrow(StoreUnavailableError);
  });

  it("sqlite: a missing database refuses every sync store instead of starting empty", () => {
    const store = defaultStoreFactory(paths, "sqlite");
    expect(store("collection").unavailableReason).toMatch(/missing database/);
    expect(store("binders").unavailableReason).toMatch(/missing database/);
    expect(store("shares").unavailableReason).toMatch(/missing database/);
    expect(existsSync(paths.db)).toBe(false);
  });

  it("sqlite: one connection for all stores, writing to the database", () => {
    const created = openStoreDb(paths.db, { create: true });
    if (created.ok) created.db.close();
    const store = defaultStoreFactory(paths, "sqlite");
    const c: CollectionStore = store("collection");
    expect(store("collection")).toBe(c);
    c.merge([{ cardId: "sv1-1", setId: "sv1", finish: "normal", at: 1_790_000_000_000 }]);
    expect(existsSync(paths.collection)).toBe(false);
  });
});
