import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_HISTORY_CARDS,
  PriceWatchJob,
  PriceWatchStore,
  parsePriceWatchFile,
  priceWatchedCards,
  pruneHistory,
  upsertDay,
} from "./priceWatch.ts";
import { localDay, type ValuationSources } from "./valueHistory.ts";
import { MAX_DAYS, MAX_WATCHED, type PriceDay } from "../src/models/priceWatch.ts";

// Scratch paths only: never D:\services\data.
let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-price-watch-"));
  file = join(dir, "price-watch.json");
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date(2026, 11, 14, 9, 30).getTime();
const DAY = localDay(NOW);

function pd(over: Partial<PriceDay> = {}): PriceDay {
  return { day: DAY, prices: { normal: 1 }, at: NOW, ...over };
}

/**
 * sv3: TCGdex prices #1 normal and #2 normal+reverse; #3 exists but is unpriced.
 * smp: TCGdex has nothing; the catalog prices SM210 holo.
 * xx: both sources fail.
 */
function makeSources(calls: string[] = []): ValuationSources {
  return {
    async printings(setId) {
      calls.push(`printings:${setId}`);
      if (setId === "sv3") {
        return {
          "1": [{ type: "normal", price: 2 }],
          "2": [
            { type: "normal", price: 1 },
            { type: "reverse", price: 3 },
          ],
          "3": [{ type: "normal" }],
        } as never;
      }
      if (setId === "smp") return {} as never;
      return null;
    },
    async catalogPrices(setId): Promise<Record<string, number> | null> {
      calls.push(`catalog:${setId}`);
      if (setId === "smp") return { "smp-SM210|holofoil": 169.02 };
      if (setId === "sv3") return {};
      throw new Error("upstream");
    },
  };
}

describe("parsePriceWatchFile", () => {
  it("reads a good file and drops bad entries, counting them", () => {
    const parsed = parsePriceWatchFile({
      version: 1,
      currency: "USD",
      watched: ["sv3-1", "nope", "sv3-1"],
      cards: { "sv3-1": [pd(), "junk"], "bad id": [pd()] },
    });
    expect(parsed).toEqual({
      ok: true,
      state: { watched: ["sv3-1"], cards: { "sv3-1": [pd()] } },
      dropped: 4,
    });
  });

  it.each([
    ["not an object", []],
    ["a future version", { version: 2, watched: [], cards: {} }],
    ["watched not a list", { version: 1, watched: "sv3-1", cards: {} }],
    ["cards not an object", { version: 1, watched: [], cards: [] }],
  ])("refuses %s", (_n, raw) => {
    expect(parsePriceWatchFile(raw).ok).toBe(false);
  });
});

describe("upsertDay", () => {
  it("adds a new day in order and caps the days kept", () => {
    const days = [pd({ day: "2026-12-15" })];
    expect(upsertDay(days, pd()).days.map((d) => d.day)).toEqual([DAY, "2026-12-15"]);

    const many = Array.from({ length: MAX_DAYS }, (_, i) =>
      pd({ day: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10) }),
    );
    const next = upsertDay(many, pd({ day: "2099-01-01" }));
    expect(next.days).toHaveLength(MAX_DAYS);
    expect(next.days.at(-1)?.day).toBe("2099-01-01");
    expect(next.days[0]?.day).toBe(many[1]?.day);
  });

  it("does not duplicate a day; replaces it only with better coverage", () => {
    const days = [pd({ prices: { normal: 1, reverse: 2 } })];
    expect(upsertDay(days, pd({ prices: { normal: 5 } })).changed).toBe(false);
    expect(upsertDay(days, pd({ prices: { normal: 5, reverse: 6 } })).changed).toBe(false);
    const better = upsertDay(days, pd({ prices: { normal: 5, reverse: 6, holo: 7 } }));
    expect(better.changed).toBe(true);
    expect(better.days).toHaveLength(1);
    expect(better.days[0]?.prices).toEqual({ normal: 5, reverse: 6, holo: 7 });
  });
});

describe("pruneHistory", () => {
  it("keeps every watched card and drops the stalest unwatched ones past the cap", () => {
    const cards: Record<string, PriceDay[]> = {};
    for (let i = 0; i < MAX_HISTORY_CARDS + 2; i++) {
      cards[`old-${i}`] = [pd({ day: `2026-01-${String((i % 28) + 1).padStart(2, "0")}` })];
    }
    cards["sv3-1"] = [pd({ day: "2020-01-01" })];
    const pruned = pruneHistory({ watched: ["sv3-1"], cards });
    expect(Object.keys(pruned.cards)).toHaveLength(MAX_HISTORY_CARDS);
    expect(pruned.cards["sv3-1"]).toBeDefined();
  });
});

describe("PriceWatchStore", () => {
  it("opens nothing until used, and a missing file is an empty list", () => {
    const store = new PriceWatchStore(file);
    expect(store.watched()).toEqual([]);
    expect(existsSync(file)).toBe(false);
  });

  it("replaces the watched list and keeps history; writes the versioned file", () => {
    const store = new PriceWatchStore(file);
    expect(store.setWatched(["sv3-1", "sv3-2"])).toBe("ok");
    expect(store.record(new Map([["sv3-1", pd()]]))).toBe(1);
    expect(store.setWatched(["sv3-2"])).toBe("ok");
    const again = new PriceWatchStore(file);
    expect(again.body()).toEqual({
      version: 1,
      currency: "USD",
      watched: ["sv3-2"],
      cards: { "sv3-1": [pd()] },
    });
    expect(store.setWatched(Array.from({ length: MAX_WATCHED + 3 }, (_, i) => `sv3-${i}`))).toBe("ok");
    expect(store.watched()).toHaveLength(MAX_WATCHED);
  });

  it("does not duplicate the same day across runs", () => {
    const store = new PriceWatchStore(file);
    store.setWatched(["sv3-1"]);
    expect(store.record(new Map([["sv3-1", pd()]]))).toBe(1);
    expect(store.record(new Map([["sv3-1", pd({ prices: { normal: 9 } })]]))).toBe(0);
    expect(new PriceWatchStore(file).body()?.cards["sv3-1"]).toEqual([pd()]);
  });

  it("refuses a corrupt file and never overwrites it", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    writeFileSync(file, "{not json");
    const store = new PriceWatchStore(file);
    expect(store.unavailableReason).toMatch(/invalid JSON/);
    expect(store.body()).toBeNull();
    expect(store.setWatched(["sv3-1"])).toBe("unavailable");
    expect(store.record(new Map([["sv3-1", pd()]]))).toBe(0);
    expect(readFileSync(file, "utf8")).toBe("{not json");
    expect(err).toHaveBeenCalled();
  });

  it("refuses a file from a future version and leaves it as found", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const text = JSON.stringify({ version: 2, watched: [], cards: {} });
    writeFileSync(file, text);
    expect(new PriceWatchStore(file).setWatched([])).toBe("unavailable");
    expect(readFileSync(file, "utf8")).toBe(text);
  });
});

describe("priceWatchedCards", () => {
  it("prices by Home's rule, skips an unpriced card, and gives partial results for a failed set", async () => {
    const calls: string[] = [];
    const result = await priceWatchedCards(
      ["sv3-1", "sv3-2", "sv3-3", "smp-SM210", "xx-1"],
      makeSources(calls),
      NOW,
    );
    expect(Object.fromEntries(result.days)).toEqual({
      "sv3-1": { day: DAY, prices: { normal: 2 }, at: NOW },
      "sv3-2": { day: DAY, prices: { normal: 1, reverse: 3 }, at: NOW },
      "smp-SM210": { day: DAY, prices: { holo: 169.02 }, at: NOW },
    });
    // Unpriced: no entry, never a 0.
    expect(result.days.has("sv3-3")).toBe(false);
    expect(result.unpriced).toEqual(["sv3-3"]);
    // xx failed: no entry today, retried later; it cost the others nothing.
    expect(result.retry).toEqual(["xx-1"]);
    // Each set loaded once, however many of its cards are watched.
    expect(calls.filter((c) => c === "printings:sv3")).toHaveLength(1);
    expect(calls.filter((c) => c === "catalog:sv3")).toHaveLength(1);
  });
});

describe("PriceWatchJob", () => {
  it("records watched cards once a day, retries only a failed set, and picks up a new card", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const store = new PriceWatchStore(file);
    store.setWatched(["sv3-1", "xx-1"]);
    const calls: string[] = [];
    let now = NOW;
    const job = new PriceWatchJob(store, makeSources(calls), () => now);

    expect(await job.tick()).toBe("recorded");
    expect(store.body()?.cards).toEqual({ "sv3-1": [pd({ prices: { normal: 2 } })] });

    calls.length = 0;
    expect(await job.tick()).toBe("unchanged"); // only xx retried
    expect(calls).toEqual(["printings:xx", "catalog:xx"]);

    store.setWatched(["sv3-1", "xx-1", "sv3-2"]);
    calls.length = 0;
    expect(await job.tick()).toBe("recorded");
    expect(calls.sort()).toEqual(["catalog:sv3", "catalog:xx", "printings:sv3", "printings:xx"]);

    now += 86_400_000;
    expect(await job.tick()).toBe("recorded"); // a new day
    expect(store.body()?.cards["sv3-1"]?.map((d) => d.day)).toEqual([DAY, localDay(now)]);
  });

  it("does nothing with no watched cards or a refused file", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await new PriceWatchJob(new PriceWatchStore(file), makeSources()).tick()).toBe("empty");
    expect(existsSync(file)).toBe(false);
    writeFileSync(file, "");
    expect(await new PriceWatchJob(new PriceWatchStore(file), makeSources()).tick()).toBe("skipped");
  });
});
