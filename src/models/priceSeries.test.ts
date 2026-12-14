import { describe, expect, it } from "vitest";
import { buildPriceSeries, pickFinish } from "./priceSeries.ts";
import type { PriceDay } from "./priceWatch.ts";

const day = (d: string, prices: Record<string, number>): PriceDay => ({ day: d, prices, at: 1 });

describe("buildPriceSeries", () => {
  it("has no series without days", () => {
    expect(buildPriceSeries([])).toBeNull();
  });

  it("has no series from a single day", () => {
    expect(buildPriceSeries([day("2026-12-01", { normal: 1 })])).toBeNull();
  });

  it("draws consecutive days as one run", () => {
    const s = buildPriceSeries([
      day("2026-12-01", { normal: 1 }),
      day("2026-12-02", { normal: 2 }),
      day("2026-12-03", { normal: 1.5 }),
    ]);
    expect(s?.segments).toHaveLength(1);
    expect(s?.span).toBe(3);
    expect(s?.min).toBe(1);
    expect(s?.max).toBe(2);
    expect(s?.latest.price).toBe(1.5);
  });

  it("splits the line at a missing day, never filling it", () => {
    const s = buildPriceSeries([
      day("2026-12-01", { normal: 1 }),
      day("2026-12-02", { normal: 2 }),
      day("2026-12-05", { normal: 3 }),
    ]);
    expect(s?.segments.map((r) => r.length)).toEqual([2, 1]);
    expect(s?.points.map((p) => p.index)).toEqual([0, 1, 4]);
    expect(s?.span).toBe(5);
  });

  it("splits at a day where the printing had no price", () => {
    const s = buildPriceSeries([
      day("2026-12-01", { normal: 1 }),
      day("2026-12-02", { holo: 9 }),
      day("2026-12-03", { normal: 1 }),
      day("2026-12-04", { normal: 1 }),
    ]);
    expect(s?.finish).toBe("normal");
    expect(s?.segments.map((r) => r.length)).toEqual([1, 2]);
  });

  it("works across a month end", () => {
    const s = buildPriceSeries([day("2026-11-30", { normal: 1 }), day("2026-12-01", { normal: 2 })]);
    expect(s?.segments).toHaveLength(1);
  });
});

describe("pickFinish", () => {
  it("takes the printing with the most days", () => {
    expect(pickFinish([day("2026-12-01", { holo: 5 }), day("2026-12-02", { holo: 5, normal: 1 })])).toBe(
      "holo",
    );
  });

  it("prefers normal on a tie", () => {
    expect(pickFinish([day("2026-12-01", { holo: 5, normal: 1 })])).toBe("normal");
  });

  it("is null with nothing priced", () => {
    expect(pickFinish([])).toBeNull();
  });
});
