import { describe, expect, it } from "vitest";
import { createMemoryStorage, VersionedStore } from "./versioned.ts";
import {
  DEFAULT_THRESHOLD,
  EMPTY_PRICE_WATCH,
  MAX_WATCHED,
  PRICE_WATCH_KEY,
  isWatchFull,
  isWatching,
  parsePriceWatch,
  readPriceWatch,
  setThreshold,
  unwatchCard,
  watchCard,
  writePriceWatch,
} from "./priceWatch.ts";
import { isMetricEvent } from "../models/metricsEvents.ts";

function fresh() {
  const backend = createMemoryStorage();
  return { backend, store: new VersionedStore(backend) };
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `sv3-${i + 1}`);

describe("parsePriceWatch", () => {
  it.each([
    ["null", null],
    ["a string", "sv3-223"],
    ["an array", ["sv3-223"]],
    ["a number", 7],
  ])("turns %s into the empty state", (_n, raw) => {
    expect(parsePriceWatch(raw)).toEqual(EMPTY_PRICE_WATCH);
  });

  it("drops bad ids and duplicates, keeping order", () => {
    const parsed = parsePriceWatch({ v: 1, cards: ["sv3-223", 4, "", "nodash", "sv3-223", "base1-4"] });
    expect(parsed.cards).toEqual(["sv3-223", "base1-4"]);
  });

  it("keeps only the first MAX_WATCHED cards", () => {
    expect(parsePriceWatch({ cards: ids(MAX_WATCHED + 5) }).cards).toEqual(ids(MAX_WATCHED));
  });

  it("falls back to the default threshold for anything out of range", () => {
    expect(parsePriceWatch({ cards: [], threshold: 25 }).threshold).toBe(25);
    expect(parsePriceWatch({ cards: [], threshold: 12.6 }).threshold).toBe(13);
    for (const bad of [0, -5, 101, Number.NaN, "10", null]) {
      expect(parsePriceWatch({ cards: [], threshold: bad }).threshold).toBe(DEFAULT_THRESHOLD);
    }
  });

  it("migrates on read: a missing version or threshold still reads", () => {
    expect(parsePriceWatch({ cards: ["sv3-223"] })).toEqual({
      v: 1,
      cards: ["sv3-223"],
      threshold: DEFAULT_THRESHOLD,
    });
  });
});

describe("watch list edits", () => {
  it("watches once, unwatches, and refuses past the cap", () => {
    const one = watchCard(EMPTY_PRICE_WATCH, "sv3-223");
    expect(one.cards).toEqual(["sv3-223"]);
    expect(watchCard(one, "sv3-223")).toBe(one);
    expect(isWatching(one, "sv3-223")).toBe(true);
    expect(unwatchCard(one, "sv3-223").cards).toEqual([]);

    const full = { ...EMPTY_PRICE_WATCH, cards: ids(MAX_WATCHED) };
    expect(isWatchFull(full)).toBe(true);
    expect(watchCard(full, "base1-4")).toBe(full);
  });

  it("refuses an id that is not a card id", () => {
    expect(watchCard(EMPTY_PRICE_WATCH, "not a card")).toBe(EMPTY_PRICE_WATCH);
  });

  it("stores the threshold within range", () => {
    expect(setThreshold(EMPTY_PRICE_WATCH, 30).threshold).toBe(30);
    expect(setThreshold(EMPTY_PRICE_WATCH, 500).threshold).toBe(DEFAULT_THRESHOLD);
  });
});

describe("price watch storage", () => {
  it("round-trips under its own namespaced key", () => {
    const { backend, store } = fresh();
    const state = setThreshold(watchCard(EMPTY_PRICE_WATCH, "sv3-223"), 20);
    expect(writePriceWatch(state, store)).toBe(true);
    expect(readPriceWatch(store)).toEqual(state);
    expect(backend.getItem(`cardlens:v1:${PRICE_WATCH_KEY}`)).not.toBeNull();
    expect(PRICE_WATCH_KEY).toBe("price-watch:v1");
  });

  it("reads corrupt storage as empty rather than throwing", () => {
    const { backend, store } = fresh();
    backend.setItem(`cardlens:v1:${PRICE_WATCH_KEY}`, "{not json");
    expect(readPriceWatch(store)).toEqual(EMPTY_PRICE_WATCH);
    backend.setItem(`cardlens:v1:${PRICE_WATCH_KEY}`, JSON.stringify({ cards: "sv3-223" }));
    expect(readPriceWatch(store).cards).toEqual([]);
  });
});

describe("metrics vocabulary", () => {
  it("knows screen.watchlist, so the server keeps it once deployed", () => {
    expect(isMetricEvent("screen.watchlist")).toBe(true);
  });
});
