import { describe, expect, it } from "vitest";
import {
  MAX_DAYS,
  MAX_WATCHED,
  isWatchCardId,
  parsePriceDay,
  parsePriceDays,
  parsePriceWatchBody,
  parseWatchedIds,
  type PriceDay,
} from "./priceWatch.ts";

const day = (over: Partial<PriceDay> = {}): PriceDay => ({
  day: "2026-12-14",
  prices: { normal: 1.5, holo: 4 },
  at: 1_765_700_000_000,
  ...over,
});

describe("isWatchCardId", () => {
  it.each(["sv3-223", "base1-4", "swshp-SWSH001", "sv3pt5-1a", "xy7-TG01"])("accepts %s", (id) => {
    expect(isWatchCardId(id)).toBe(true);
  });
  it.each(["", "sv3", "-1", "sv3-", "sv3 223", "../x-1", 5, null, `${"a".repeat(70)}-1`])(
    "rejects %s",
    (id) => {
      expect(isWatchCardId(id)).toBe(false);
    },
  );
});

describe("parsePriceDay", () => {
  it("round-trips a day", () => {
    expect(parsePriceDay(JSON.parse(JSON.stringify(day())))).toEqual(day());
  });

  it("drops zero, negative and non-number prices, never keeping a 0", () => {
    expect(
      parsePriceDay(day({ prices: { normal: 0, holo: -1, reverse: "2" as unknown as number, x: 3 } })),
    ).toEqual(day({ prices: { x: 3 } }));
  });

  it.each([
    ["no priced printing", { prices: { normal: 0 } }],
    ["a bad day", { day: "14/12/2026" }],
    ["an impossible day", { day: "2026-13-40" }],
    ["a NaN at", { at: Number.NaN }],
    ["prices as an array", { prices: [] as unknown as Record<string, number> }],
  ])("rejects %s", (_n, over) => {
    expect(parsePriceDay(day(over))).toBeNull();
  });
});

describe("parsePriceDays", () => {
  it("keeps one entry a day (the better covered), oldest first, capped", () => {
    const parsed = parsePriceDays([
      day({ day: "2026-12-14", prices: { normal: 1 } }),
      day({ day: "2026-12-13" }),
      day({ day: "2026-12-14", prices: { normal: 2, holo: 5 } }),
      "junk",
    ]);
    expect(parsed.map((d) => d.day)).toEqual(["2026-12-13", "2026-12-14"]);
    expect(parsed[1]?.prices).toEqual({ normal: 2, holo: 5 });

    const many = Array.from({ length: MAX_DAYS + 10 }, (_, i) =>
      day({ day: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10) }),
    );
    const capped = parsePriceDays(many);
    expect(capped).toHaveLength(MAX_DAYS);
    expect(capped[0]?.day).toBe(many[10]?.day);
  });
});

describe("parseWatchedIds", () => {
  it("dedupes in order", () => {
    expect(parseWatchedIds(["sv3-223", "base1-4", "sv3-223"])).toEqual(["sv3-223", "base1-4"]);
    expect(parseWatchedIds([])).toEqual([]);
  });

  it("refuses a non-list, any bad id, or more than the cap", () => {
    expect(parseWatchedIds("sv3-223")).toBeNull();
    expect(parseWatchedIds(["sv3-223", "nope"])).toBeNull();
    expect(parseWatchedIds(Array.from({ length: MAX_WATCHED + 1 }, (_, i) => `sv3-${i}`))).toBeNull();
    expect(parseWatchedIds(Array.from({ length: MAX_WATCHED }, (_, i) => `sv3-${i}`))).toHaveLength(
      MAX_WATCHED,
    );
  });
});

describe("parsePriceWatchBody", () => {
  it("reads a body and drops what it does not understand", () => {
    const body = parsePriceWatchBody({
      version: 1,
      currency: "USD",
      watched: ["sv3-223", 7],
      cards: { "sv3-223": [day()], "bad id": [day()], "base1-4": "junk" },
    });
    expect(body).toEqual({
      version: 1,
      currency: "USD",
      watched: ["sv3-223"],
      cards: { "sv3-223": [day()] },
    });
  });

  it("is null for another version or a non-object", () => {
    expect(parsePriceWatchBody({ version: 2, watched: [], cards: {} })).toBeNull();
    expect(parsePriceWatchBody(null)).toBeNull();
    expect(parsePriceWatchBody([])).toBeNull();
  });
});
