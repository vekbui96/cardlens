import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openStoreDb } from "./sqlite.ts";
import {
  backupDb,
  exportJson,
  importJson,
  pathsIn,
  STORE_FILES,
  TransferError,
  verifyStores,
  watermarkProbes,
} from "./storeTransfer.ts";
import { sqliteStores, type StorePaths } from "./stores.ts";

const T0 = 1_790_000_000_000;
let dir: string;
let data: string;
let paths: StorePaths;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-transfer-"));
  data = join(dir, "data");
  mkdirSync(data);
  paths = pathsIn(data);
});

afterEach(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows: a test that leaves a connection open; the OS temp dir is fine
  }
});

/** Files exactly as the JSON stores write them (so an export can be byte-compared). */
function writeFixtures(): void {
  const collection = [
    { cardId: "sv1-1", setId: "sv1", finish: "normal", at: T0 },
    { cardId: "sv1-2", setId: "sv1", number: "2", excluded: true, finish: "reverse:pokeball", at: T0 + 1 },
    { cardId: "sv1-3", setId: "sv1", finish: "holo", at: T0, deletedAt: T0 + 9 },
    { cardId: "op1-1", setId: "op1", game: "one-piece", finish: "normal", at: T0 + 2.5 },
  ];
  writeFileSync(paths.collection, JSON.stringify(collection));
  const binders = [
    { id: "b1", name: "Masters", format: "9", pages: [{ slots: {} }], createdAt: T0, updatedAt: T0 + 3 },
    { id: "b2", name: "Gone", format: "4", pages: [], createdAt: T0, updatedAt: T0, deletedAt: T0 + 4 },
  ];
  writeFileSync(paths.binders, JSON.stringify(binders));
  const shares = [
    { id: "AAAAAAAAAAAAAAAAAAAAAA", kind: "set", setId: "sv1", setName: "Scarlet", createdAt: T0 },
    {
      id: "BBBBBBBBBBBBBBBBBBBBBB",
      kind: "binder",
      binderId: "b1",
      binderName: "Masters",
      createdAt: T0,
      revokedAt: T0 + 1,
    },
  ];
  writeFileSync(paths.shares, JSON.stringify(shares, null, 2));
  writeFileSync(paths.metrics, JSON.stringify({ v: 1, days: { "2026-12-01": { "sync.ok": 3 } } }));
  const rows = [
    { day: "2026-12-01", total: 12.5, priced: 3, printings: 4, cards: 4, currency: "USD", at: T0 },
  ];
  writeFileSync(paths.valueHistory, JSON.stringify({ version: 1, rows }));
}

describe("import, verify, export", () => {
  it("round-trips every store byte for byte", () => {
    writeFixtures();
    const imported = importJson(paths, T0);
    expect(imported.map((r) => [r.store, r.imported, r.collapsed])).toEqual([
      ["collection", 4, 0],
      ["binders", 2, 0],
      ["shares", 2, 0],
      ["metrics", 1, 0],
      ["valueHistory", 1, 0],
    ]);
    const verified = verifyStores(paths, T0);
    expect(verified.stores.flatMap((s) => s.differences)).toEqual([]);
    expect(verified.ok).toBe(true);
    const collection = verified.stores.find((s) => s.store === "collection");
    expect(collection?.stats).toMatchObject({ live: 3, tombstones: 1, excluded: 1, watermarkMismatches: 0 });

    const out = join(dir, "export");
    exportJson(paths.db, out);
    for (const file of Object.values(STORE_FILES)) {
      expect(readFileSync(join(out, file), "utf8"), file).toBe(readFileSync(join(data, file), "utf8"));
    }
  });

  it("collapses duplicate keys and tags legacy shares the way the JSON store's next write would, and says so", () => {
    writeFileSync(
      paths.collection,
      JSON.stringify([
        { cardId: "sv1-1", setId: "sv1", finish: "holofoil", at: T0 },
        { cardId: "sv1-1", setId: "sv1", finish: "holo", at: T0 + 5 },
        { cardId: "bad" },
      ]),
    );
    writeFileSync(paths.shares, JSON.stringify([{ id: "x", setId: "sv1", setName: "S", createdAt: T0 }]));
    const imported = importJson(paths, T0);
    expect(imported.find((r) => r.store === "collection")).toMatchObject({
      raw: 3,
      parsed: 2,
      collapsed: 1,
      imported: 1,
    });
    const v = verifyStores(paths, T0);
    expect(v.ok).toBe(true);
    expect(v.stores.find((s) => s.store === "collection")).toMatchObject({
      collapsed: 1,
      droppedByParser: 1,
    });

    const out = join(dir, "export");
    const exported = exportJson(paths.db, out);
    expect(JSON.parse(readFileSync(join(out, "collection.json"), "utf8"))).toEqual([
      { cardId: "sv1-1", setId: "sv1", finish: "holo", at: T0 + 5 },
    ]);
    expect(JSON.parse(readFileSync(join(out, "shares.json"), "utf8"))[0].kind).toBe("set");
    // binders/metrics/value history had no file and are empty: not invented by the export
    expect(exported.filter((e) => e.skipped).map((e) => e.store)).toEqual([
      "binders",
      "metrics",
      "valueHistory",
    ]);
    expect(existsSync(join(out, "binders.json"))).toBe(false);
  });

  it("verify reports a changed row, a lost tombstone and a wrong stamp column, and is not ok", () => {
    writeFixtures();
    importJson(paths, T0);
    const h = openStoreDb(paths.db);
    if (!h.ok) throw new Error(h.reason);
    h.db
      .prepare(
        "UPDATE collection SET doc = replace(doc, '\"at\":1790000000000', '\"at\":1790000000001') WHERE key = 'pokemon|sv1-1|normal'",
      )
      .run();
    h.db.prepare("DELETE FROM collection WHERE key = 'pokemon|sv1-3|holo'").run();
    h.db.prepare("UPDATE binders SET stamp = 0 WHERE key = 'b1'").run();
    h.db.close();
    const v = verifyStores(paths, T0);
    expect(v.ok).toBe(false);
    const all = v.stores.flatMap((s) => s.differences).join("\n");
    expect(all).toMatch(/sv1-1\|normal differs/);
    expect(all).toMatch(/sv1-3\|holo is in JSON, not in SQLite/);
    expect(all).toMatch(/tombstones/);
    expect(all).toMatch(/binders: derived columns of b1/);
  });

  it("verify notices the server writing after the import (JSON and SQLite no longer agree)", () => {
    writeFixtures();
    importJson(paths, T0);
    const h = openStoreDb(paths.db);
    sqliteStores(h).collection.merge(
      [{ cardId: "sv2-1", setId: "sv2", finish: "normal", at: T0 + 50 }],
      T0 + 60,
    );
    if (h.ok) h.db.close();
    expect(verifyStores(paths, T0).ok).toBe(false);
  });

  it("import refuses an existing database and a corrupt store, leaving nothing behind", () => {
    writeFixtures();
    importJson(paths, T0);
    expect(() => importJson(paths, T0)).toThrow(TransferError);

    rmSync(paths.db);
    writeFileSync(paths.binders, "{oops");
    expect(() => importJson(paths, T0)).toThrow(/binders\.json is invalid JSON/);
    expect(existsSync(paths.db)).toBe(false);
    expect(existsSync(`${paths.db}.importing`)).toBe(false);
  });

  it("export refuses to overwrite unless asked; backup makes a checked snapshot", () => {
    writeFixtures();
    importJson(paths, T0);
    expect(() => exportJson(paths.db, data)).toThrow(/refusing to overwrite/);
    exportJson(paths.db, data, { overwrite: true });

    const snap = join(dir, "snap.db");
    const b = backupDb(paths.db, snap);
    expect(b.bytes).toBeGreaterThan(0);
    expect(b.meta["count.collection"]).toBe("4");
    expect(() => backupDb(paths.db, snap)).toThrow(/already exists/);
    const restored = join(dir, "restored");
    exportJson(snap, restored);
    expect(readFileSync(join(restored, "collection.json"), "utf8")).toBe(
      readFileSync(paths.collection, "utf8"),
    );
  });
});

describe("watermarkProbes", () => {
  it("probes zero, each stamp, one before it and past the newest", () => {
    expect(watermarkProbes([10, 10, 20])).toEqual([0, 9, 10, 19, 20, 21]);
    expect(watermarkProbes([])).toEqual([0]);
  });
});
