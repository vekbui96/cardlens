import { describe, expect, it } from "vitest";
import { windowChangePct, type EurAverages } from "./movement.ts";
import { crossedThreshold, movedCount, movedLine, watchChange } from "./watchMovement.ts";

const eur = (avg1: number, avg7: number, avg30: number): EurAverages => ({ avg1, avg7, avg30 });

describe("windowChangePct", () => {
  it("is avg1 against avg7 for 7 days and against avg30 for 30", () => {
    expect(windowChangePct(eur(12, 10, 20), 7)).toBeCloseTo(20);
    expect(windowChangePct(eur(12, 10, 20), 30)).toBeCloseTo(-40);
  });

  it("has no figure without averages or under the cheap-card floor", () => {
    expect(windowChangePct(undefined, 7)).toBeUndefined();
    expect(windowChangePct(eur(0.04, 0.03, 0.03), 7)).toBeUndefined();
    expect(windowChangePct(eur(2, 0.5, 2), 7)).toBeUndefined();
    expect(windowChangePct(eur(2, 2, 0.5), 30)).toBeUndefined();
  });
});

describe("watchChange", () => {
  it("reports each window on its own", () => {
    const change = watchChange(eur(11, 10, 0.5));
    expect(change.pct7).toBeCloseTo(10);
    expect(change.pct30).toBeUndefined();
  });

  it("is empty for an unpriced card", () => {
    expect(watchChange(undefined)).toEqual({});
  });
});

describe("crossedThreshold", () => {
  it("counts a rise and a fall past the threshold", () => {
    expect(crossedThreshold({ pct7: 12 }, 10)).toBe(true);
    expect(crossedThreshold({ pct30: -12 }, 10)).toBe(true);
  });

  it("includes exactly the threshold and excludes less", () => {
    expect(crossedThreshold({ pct7: 10 }, 10)).toBe(true);
    expect(crossedThreshold({ pct7: 9.9, pct30: -9.9 }, 10)).toBe(false);
  });

  it("never counts a window with no figure", () => {
    expect(crossedThreshold({}, 1)).toBe(false);
  });
});

describe("movedCount and movedLine", () => {
  it("is zero when nothing crossed, so Home draws no row", () => {
    expect(movedCount([{ pct7: 2 }, { pct30: -3 }, {}, undefined], 10)).toBe(0);
  });

  it("counts cards that crossed in either direction", () => {
    expect(movedCount([{ pct7: 15 }, { pct30: -25 }, { pct7: 1 }], 10)).toBe(2);
  });

  it("words the count", () => {
    expect(movedLine(1, 10)).toBe("1 watched card moved 10% or more");
    expect(movedLine(3, 5)).toBe("3 watched cards moved 5% or more");
  });
});
