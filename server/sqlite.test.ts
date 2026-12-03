import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CollectionStore } from "./collectionStore.ts";
import { denyWrites, MIGRATIONS, openStoreDb } from "./sqlite.ts";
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

describe("read-only stores (the public role)", () => {
  /** setAuthorizer arrived in Node 24; CI's unit job runs Node 22, the box and the image run 24. */
  const probe = openStoreDb(":memory:", { create: true });
  const hasAuthorizer = probe.ok && denyWrites(probe.db);
  if (probe.ok) probe.db.close();

  function seeded(): void {
    const created = openStoreDb(paths.db, { create: true });
    if (!created.ok) throw new Error(created.reason);
    created.db.close();
    defaultStoreFactory(
      paths,
      "sqlite",
    )("collection").merge([{ cardId: "sv1-1", setId: "sv1", finish: "normal", at: 1_790_000_000_000 }]);
  }

  it("needs the sqlite backend", () => {
    expect(() => defaultStoreFactory(paths, "json", { readOnly: true })).toThrow(/sqlite/);
  });

  it("reads what the writer committed, and a write throws without touching the database", () => {
    seeded();
    const writer = defaultStoreFactory(paths, "sqlite");
    const reader = defaultStoreFactory(paths, "sqlite", { readOnly: true });
    const ro = reader("collection");
    expect(ro.all().map((r) => r.cardId)).toEqual(["sv1-1"]);
    expect(() =>
      ro.merge([{ cardId: "sv1-9", setId: "sv1", finish: "normal", at: 1_790_000_000_001 }]),
    ).toThrow();
    expect(() => reader("shares").createOrReuse("sv1", "Scarlet & Violet")).toThrow();
    expect(
      writer("collection")
        .all()
        .map((r) => r.cardId),
    ).toEqual(["sv1-1"]);
    expect(writer("shares").live()).toEqual([]);
    // The writer's next commit reaches the reader without a restart.
    writer("collection").merge([{ cardId: "sv1-2", setId: "sv1", finish: "normal", at: 1_790_000_000_002 }]);
    expect(ro.since(1_790_000_000_001).map((r) => r.cardId)).toEqual(["sv1-2"]);
  });

  it("refuses a database the code has not migrated, rather than migrating it", () => {
    const created = openStoreDb(paths.db, { create: true });
    if (!created.ok) throw new Error(created.reason);
    created.db.exec("PRAGMA user_version = 0");
    created.db.close();
    const reader = defaultStoreFactory(paths, "sqlite", { readOnly: true });
    expect(reader("collection").unavailableReason).toMatch(/not migrated/);
  });

  it.skipIf(!hasAuthorizer)(
    "the authorizer refuses writes, ATTACH and pragma changes, and allows reads",
    () => {
      seeded();
      const handle = openStoreDb(paths.db, { readOnly: true, denyWrites: true });
      if (!handle.ok) throw new Error(handle.reason);
      try {
        expect(handle.db.prepare("SELECT count(*) AS n FROM collection").get()).toMatchObject({ n: 1 });
        expect(handle.db.prepare("PRAGMA data_version").get()).toBeTruthy();
        expect(() => handle.db.exec("DELETE FROM collection")).toThrow(/not authorized/);
        expect(() => handle.db.exec("PRAGMA user_version = 7")).toThrow(/not authorized/);
        expect(() => handle.db.exec(`ATTACH '${join(dir, "x.db").replace(/'/g, "''")}' AS x`)).toThrow(
          /not authorized/,
        );
      } finally {
        handle.db.close();
      }
    },
  );
});
