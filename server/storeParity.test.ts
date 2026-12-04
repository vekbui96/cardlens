import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BinderStore, bindersTable } from "./binderStore.ts";
import { CollectionStore, collectionTable } from "./collectionStore.ts";
import { MetricsStore, metricsTable, type MetricsDays } from "./metricsStore.ts";
import { ShareStore, sharesTable } from "./shareStore.ts";
import { openStoreDb, type StoreDb } from "./sqlite.ts";
import { StoreUnavailableError } from "./storeFile.ts";
import { sqliteTableStorage } from "./storeStorage.ts";
import { ValueHistoryStore, valueHistoryTable, type ValueRow } from "./valueHistory.ts";
import type { Binder } from "../src/models/binderLayout.ts";
import { TOMBSTONE_TTL_MS, type OwnedPrinting } from "../src/storage/printings.ts";

/**
 * The same sync scenarios against both backends. Each backend is a factory that opens the
 * five stores on the durable copy; calling it again is a restart, which checks that what came
 * back is exactly what was held (rows, order, tombstones).
 */

let dir: string;
const handles: StoreDb[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-parity-"));
});

afterEach(() => {
  for (const h of handles.splice(0)) if (h.ok) h.db.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Open {
  collection: () => CollectionStore;
  binders: () => BinderStore;
  shares: () => ShareStore;
  metrics: () => MetricsStore;
  valueHistory: () => ValueHistoryStore;
}

function jsonBackend(): Open {
  return {
    collection: () => new CollectionStore(join(dir, "collection.json")),
    binders: () => new BinderStore(join(dir, "binders.json")),
    shares: () => new ShareStore(join(dir, "shares.json")),
    metrics: () => new MetricsStore(join(dir, "metrics.json")),
    valueHistory: () => new ValueHistoryStore(join(dir, "value-history.json")),
  };
}

/** A new connection per open, like a restart (or a second process). */
function sqliteBackend(): Open {
  const conn = (): StoreDb => {
    const h = openStoreDb(join(dir, "cardlens.db"), { create: true });
    handles.push(h);
    return h;
  };
  return {
    collection: () => new CollectionStore(sqliteTableStorage(conn(), collectionTable)),
    binders: () => new BinderStore(sqliteTableStorage(conn(), bindersTable)),
    shares: () => new ShareStore(sqliteTableStorage(conn(), sharesTable)),
    metrics: () => new MetricsStore(sqliteTableStorage(conn(), metricsTable)),
    valueHistory: () => new ValueHistoryStore(sqliteTableStorage(conn(), valueHistoryTable)),
  };
}

const BACKENDS: [string, () => Open][] = [
  ["json", jsonBackend],
  ["sqlite", sqliteBackend],
];

const T0 = 1_790_000_000_000; // a plausible epoch: tombstones younger than 180 days survive the prune
const row = (cardId: string, over: Partial<OwnedPrinting> = {}): OwnedPrinting => ({
  cardId,
  setId: cardId.slice(0, cardId.lastIndexOf("-")),
  finish: "normal",
  at: T0,
  ...over,
});
const binder = (id: string, over: Partial<Binder> = {}): Binder => ({
  id,
  name: id,
  format: "9",
  pages: [{ slots: {} }],
  createdAt: T0,
  updatedAt: T0,
  ...over,
});

/** A small deterministic PRNG, so a failing sequence can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe.each(BACKENDS)("collection on %s", (_name, backend) => {
  it("merges, answers since(watermark) strictly after it, and keeps everything across a restart", () => {
    const open = backend();
    const store = open.collection();
    store.merge([row("sv1-1"), row("sv1-2", { at: T0 + 10 })], T0 + 20);
    expect(store.since(T0).map((r) => r.cardId)).toEqual(["sv1-2"]);
    expect(store.since(T0 + 10)).toEqual([]);
    expect(store.since(T0 - 1)).toHaveLength(2);
    expect(open.collection().all()).toEqual(store.all());
  });

  it("lets a tombstone outrank a stale mark in either order, and win a tie", () => {
    const open = backend();
    const a = open.collection();
    a.merge([row("sv1-1", { at: T0, deletedAt: T0 + 5 })], T0 + 10);
    a.merge([row("sv1-1", { at: T0 + 1 })], T0 + 10); // stale mark arrives later
    expect(a.all()).toEqual([row("sv1-1", { at: T0, deletedAt: T0 + 5 })]);
    a.merge([row("sv1-1", { at: T0 + 5 })], T0 + 10); // same stamp: the tombstone wins the tie
    expect(a.all()[0]?.deletedAt).toBe(T0 + 5);
    a.merge([row("sv1-1", { at: T0 + 6 })], T0 + 10); // a newer mark revives it
    expect(a.all()).toEqual([row("sv1-1", { at: T0 + 6 })]);
    expect(open.collection().all()).toEqual(a.all());
  });

  it("keeps the exclusion and the known collector number on a same-stamp tie, whichever arrives first", () => {
    const open = backend();
    const s = open.collection();
    s.merge([row("sv1-1", { number: "1" })], T0 + 1);
    s.merge([row("sv1-1")], T0 + 1);
    s.merge([row("sv1-2")], T0 + 1);
    s.merge([row("sv1-2", { excluded: true })], T0 + 1);
    const back = open.collection().all();
    expect(back.find((r) => r.cardId === "sv1-1")?.number).toBe("1");
    expect(back.find((r) => r.cardId === "sv1-2")?.excluded).toBe(true);
    expect(back).toEqual(s.all());
  });

  it("prunes tombstones only after 180 days, and a re-added key goes to the end", () => {
    const open = backend();
    const s = open.collection();
    s.merge([row("sv1-1", { deletedAt: T0 + 1 }), row("sv1-2"), row("sv1-3")], T0 + 2);
    s.merge([], T0 + 1 + TOMBSTONE_TTL_MS - 1);
    expect(s.all()).toHaveLength(3);
    s.merge([], T0 + 1 + TOMBSTONE_TTL_MS);
    expect(s.all().map((r) => r.cardId)).toEqual(["sv1-2", "sv1-3"]);
    s.merge([row("sv1-1", { at: T0 + TOMBSTONE_TTL_MS + 5 })], T0 + TOMBSTONE_TTL_MS + 10);
    expect(s.all().map((r) => r.cardId)).toEqual(["sv1-2", "sv1-3", "sv1-1"]);
    expect(open.collection().all()).toEqual(s.all());
  });

  it("refuses to write while unavailable", () => {
    const open = backend();
    const s = open.collection();
    if (s.unavailableReason) throw new Error("fresh store unavailable");
    // A JSON store on a corrupt file; the SQLite counterpart is in sqlite.test.ts.
    writeFileSync(join(dir, "broken.json"), "{not json");
    const broken = new CollectionStore(join(dir, "broken.json"));
    expect(broken.unavailableReason).toMatch(/invalid JSON/);
    expect(() => broken.merge([row("sv1-1")])).toThrow(StoreUnavailableError);
  });
});

describe.each(BACKENDS)("binders on %s", (_name, backend) => {
  it("is last-write-wins per binder with tombstone ties, prunes at 180 days, and survives a restart", () => {
    const open = backend();
    const s = open.binders();
    s.merge([binder("a"), binder("b", { updatedAt: T0 + 5 })], T0 + 10);
    s.merge([binder("a", { name: "older", updatedAt: T0 - 1 })], T0 + 10);
    expect(s.all().find((b) => b.id === "a")?.name).toBe("a");
    s.merge([binder("b", { pages: [], deletedAt: T0 + 5 })], T0 + 10); // tie: tombstone
    expect(s.all().find((b) => b.id === "b")?.deletedAt).toBe(T0 + 5);
    expect(s.since(T0).map((b) => b.id)).toEqual(["b"]);
    expect(open.binders().all()).toEqual(s.all());
    s.merge([], T0 + 5 + TOMBSTONE_TTL_MS);
    expect(s.all().map((b) => b.id)).toEqual(["a"]);
    expect(open.binders().all()).toEqual(s.all());
  });

  it("finds referenced images from live binders only", () => {
    const s = backend().binders();
    const art = { slots: { "0": { kind: "image" as const, imageId: "abcdefabcdefabcdefabcd" } } };
    s.merge([binder("a", { pages: [art] })], T0 + 1);
    expect([...s.referencedImages()]).toEqual(["abcdefabcdefabcdefabcd"]);
  });
});

describe.each(BACKENDS)("shares on %s", (_name, backend) => {
  it("reuses, renames, revokes and lists exactly as before, across a restart", () => {
    const open = backend();
    const s = open.shares();
    const a = s.createOrReuse("sv1", "Scarlet", T0);
    expect(s.createOrReuse("sv1", "Scarlet", T0 + 1).id).toBe(a.id);
    expect(s.createOrReuse("sv1", "Scarlet & Violet", T0 + 1)).toMatchObject({
      id: a.id,
      setName: "Scarlet & Violet",
    });
    const b = s.createOrReuseBinder("bind-1", "Trades", T0 + 2);
    expect(s.liveForBinder("bind-1")?.id).toBe(b.id);
    const again = open.shares();
    expect(again.live().map((x) => x.id)).toEqual([b.id, a.id]);
    expect(again.revoke(a.id, T0 + 3)).toBe(true);
    expect(again.get(a.id)).toBeNull();
    const c = again.createOrReuse("sv1", "Scarlet & Violet", T0 + 4);
    expect(c.id).not.toBe(a.id);
    expect(
      open
        .shares()
        .live()
        .map((x) => x.id),
    ).toEqual([c.id, b.id]);
  });
});

describe.each(BACKENDS)("metrics and value history on %s", (_name, backend) => {
  it("adds counts, prunes old days and windows them the same way", () => {
    const open = backend();
    const m = open.metrics();
    const now = Date.parse("2026-12-02T12:00:00Z");
    m.add({ "2026-12-01": { "sync.ok": 2 }, "2026-12-02": { "scan.batch": 1 } } as MetricsDays, now);
    m.add({ "2026-12-02": { "scan.batch": 2, "sync.ok": 1 } } as MetricsDays, now);
    const w = open.metrics().window(30, now);
    expect(w.days).toEqual([
      { day: "2026-12-01", counts: { "sync.ok": 2 } },
      { day: "2026-12-02", counts: { "scan.batch": 3, "sync.ok": 1 } },
    ]);
  });

  it("keeps a better-covered row per day and day order, an older day included", () => {
    const open = backend();
    const v = open.valueHistory();
    const r = (day: string, priced: number): ValueRow => ({
      day,
      total: priced * 2,
      priced,
      printings: 10,
      cards: 5,
      currency: "USD",
      at: T0,
    });
    expect(v.record(r("2026-12-02", 5))).toBe(true);
    expect(v.record(r("2026-12-02", 4))).toBe(false);
    expect(v.record(r("2026-12-02", 6))).toBe(true);
    expect(v.record(r("2026-11-30", 6))).toBe(true); // lands before, not after
    expect(
      open
        .valueHistory()
        .all()
        .map((x) => [x.day, x.priced]),
    ).toEqual([
      ["2026-11-30", 6],
      ["2026-12-02", 6],
    ]);
  });
});

describe("the two backends side by side", () => {
  it("converge to identical rows, in identical order, over a long random sync history", () => {
    const json = jsonBackend();
    const sqlite = sqliteBackend();
    let j = json.collection();
    let q = sqlite.collection();
    const next = rng(42);
    const cards = Array.from({ length: 40 }, (_, i) => `sv${1 + (i % 3)}-${i}`);
    const finishes = ["normal", "reverse", "holo", "reverse:pokeball"];
    let clock = T0;
    for (let step = 0; step < 300; step++) {
      clock += Math.floor(next() * 3) * 86_400_000; // sometimes whole days pass, so prunes happen
      const batch: OwnedPrinting[] = [];
      const n = Math.floor(next() * 6);
      for (let k = 0; k < n; k++) {
        const at = clock - Math.floor(next() * 5); // same-ms ties on purpose
        const del = next() < 0.3 ? at + Math.floor(next() * 3) : undefined;
        batch.push(
          row(cards[Math.floor(next() * cards.length)] as string, {
            finish: finishes[Math.floor(next() * finishes.length)] as string,
            at,
            ...(del !== undefined ? { deletedAt: del } : {}),
            ...(next() < 0.2 ? { excluded: true as const } : {}),
            ...(next() < 0.3 ? { number: String(Math.floor(next() * 9)) } : {}),
          }),
        );
      }
      const pruneAt = clock + (next() < 0.1 ? TOMBSTONE_TTL_MS : 0);
      expect(JSON.stringify(q.merge(batch, pruneAt))).toBe(JSON.stringify(j.merge(batch, pruneAt)));
      const wm = clock - Math.floor(next() * 3 * 86_400_000);
      expect(JSON.stringify(q.since(wm))).toBe(JSON.stringify(j.since(wm)));
      if (step % 50 === 49) {
        j = json.collection();
        q = sqlite.collection();
        expect(JSON.stringify(q.all())).toBe(JSON.stringify(j.all()));
      }
    }
    expect(j.all().some((r) => r.deletedAt !== undefined)).toBe(true);
  });

  it("converge for binders over a random history", () => {
    const json = jsonBackend();
    const sqlite = sqliteBackend();
    const j = json.binders();
    const q = sqlite.binders();
    const next = rng(7);
    let clock = T0;
    for (let step = 0; step < 200; step++) {
      clock += Math.floor(next() * 2) * 86_400_000;
      const id = `b${Math.floor(next() * 8)}`;
      const at = clock - Math.floor(next() * 3);
      const b =
        next() < 0.25
          ? binder(id, { pages: [], updatedAt: at - 1, deletedAt: at })
          : binder(id, { name: `n${step}`, updatedAt: at });
      const now = clock + (next() < 0.1 ? TOMBSTONE_TTL_MS : 0);
      expect(JSON.stringify(q.merge([b], now))).toBe(JSON.stringify(j.merge([b], now)));
    }
    expect(JSON.stringify(sqlite.binders().all())).toBe(JSON.stringify(json.binders().all()));
  });
});

describe("sqlite storage", () => {
  it("lets a second connection (the future public process) see a commit without a restart", () => {
    const open = sqliteBackend();
    const writer = open.collection();
    const reader = open.collection();
    expect(reader.all()).toEqual([]);
    writer.merge([row("sv1-1")], T0 + 1);
    expect(reader.all()).toEqual([row("sv1-1")]);
    reader.merge([row("sv1-2")], T0 + 1);
    expect(writer.since(0).map((r) => r.cardId)).toEqual(["sv1-1", "sv1-2"]);
  });

  it("a commit that lands while the reader is loading is not marked as seen (#416)", () => {
    // The public process reloads when `data_version` moved. If the owner commits after the
    // reader's SELECT but before it reads `data_version`, that commit must still count as
    // unseen; otherwise the reader keeps its old rows until the next owner write (CI caught a
    // trade link serving 35 of 40 rows).
    const w = openStoreDb(join(dir, "cardlens.db"), { create: true });
    const r = openStoreDb(join(dir, "cardlens.db"), { create: true });
    handles.push(w, r);
    if (!w.ok || !r.ok) throw new Error("open failed");
    const writer = sqliteTableStorage(w, collectionTable);
    writer.load();
    writer.save([row("sv1-1")]);

    let commitDuringLoad = false;
    const realPrepare = r.db.prepare.bind(r.db);
    const racing = {
      ...r,
      db: new Proxy(r.db, {
        get(target, prop) {
          if (prop !== "prepare") return Reflect.get(target, prop, target) as unknown;
          return (sql: string) => {
            const stmt = realPrepare(sql);
            if (!sql.startsWith("SELECT key, seq, doc")) return stmt;
            return {
              all: () => {
                const rows = stmt.all();
                if (commitDuringLoad) {
                  commitDuringLoad = false;
                  writer.save([row("sv1-1"), row("sv1-2")]);
                }
                return rows;
              },
            };
          };
        },
      }),
    } as StoreDb;
    commitDuringLoad = true;
    const reader = new CollectionStore(sqliteTableStorage(racing, collectionTable)); // loads now
    expect(commitDuringLoad).toBe(false);
    expect(reader.all().map((x) => x.cardId)).toEqual(["sv1-1", "sv1-2"]);
  });

  it("writes nothing when a save fails part-way", () => {
    const h = openStoreDb(join(dir, "cardlens.db"), { create: true });
    handles.push(h);
    const storage = sqliteTableStorage(h, collectionTable);
    storage.load();
    storage.save([row("sv1-1")]);
    expect(() => storage.save([row("sv1-2"), row("sv1-2")])).toThrow(/duplicate key/);
    const back = storage.load();
    expect(back).toEqual({ kind: "ok", value: [row("sv1-1")] });
  });

  it("canonicalises a legacy finish stored in a doc on read, like the JSON store", () => {
    const h = openStoreDb(join(dir, "cardlens.db"), { create: true });
    handles.push(h);
    if (!h.ok) throw new Error(h.reason);
    h.db
      .prepare(
        "INSERT INTO collection (key, seq, doc, card_id, set_id, finish, game, at, deleted_at, stamp, live) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        "pokemon|sv1-1|holofoil",
        0,
        JSON.stringify(row("sv1-1", { finish: "holofoil" })),
        "sv1-1",
        "sv1",
        "holofoil",
        "pokemon",
        T0,
        null,
        T0,
        1,
      );
    const s = new CollectionStore(sqliteTableStorage(h, collectionTable));
    expect(s.all()[0]?.finish).toBe("holo");
    s.merge([], T0 + 1);
    const keys = (h.db.prepare("SELECT key FROM collection").all() as { key: string }[]).map((r) => r.key);
    expect(keys).toEqual(["pokemon|sv1-1|holo"]);
  });
});
