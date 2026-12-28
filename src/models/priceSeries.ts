import type { PriceDay } from "./priceWatch.ts";

/**
 * One watched card's recorded prices as a line (#405 slice 3, #435).
 *
 * The server writes one entry per day, and only for days where something was
 * priced. A day with no entry is a gap in the line, never a zero and never a
 * guess. Prices are per printing (finish): the line follows one printing, the
 * one with the most recorded days, so a printing priced on a few days only does
 * not take over.
 */

export interface PricePoint {
  day: string;
  /** Whole days since the first recorded day: the x position. */
  index: number;
  price: number;
}

export interface PriceSeries {
  /** The printing the line follows. */
  finish: string;
  points: PricePoint[];
  /** Runs of consecutive days; a missing day splits the line. */
  segments: PricePoint[][];
  /** Calendar days from the first to the last point, inclusive. */
  span: number;
  min: number;
  max: number;
  latest: PricePoint;
}

/** Fewer recorded days than this is not a line yet. */
export const MIN_DAYS = 2;

const DAY_MS = 86_400_000;

function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
}

/** The printing with the most recorded days; ties go to "normal", then name order. */
export function pickFinish(days: PriceDay[]): string | null {
  const counts = new Map<string, number>();
  for (const d of days) for (const f of Object.keys(d.prices)) counts.set(f, (counts.get(f) ?? 0) + 1);
  let best: string | null = null;
  for (const [finish, n] of counts) {
    const bestN = best === null ? -1 : (counts.get(best) ?? 0);
    if (n > bestN) best = finish;
    else if (n === bestN && best !== null) {
      if (finish === "normal" || (best !== "normal" && finish < best)) best = finish;
    }
  }
  return best;
}

/**
 * Null when there is nothing to draw (no days, or fewer than `MIN_DAYS` priced
 * days for the printing): the panel says "Not enough days yet" for that.
 */
export function buildPriceSeries(days: PriceDay[]): PriceSeries | null {
  const finish = pickFinish(days);
  if (finish === null) return null;
  const priced = days
    .filter((d) => typeof d.prices[finish] === "number")
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  if (priced.length < MIN_DAYS) return null;

  const first = dayNumber(priced[0].day);
  const points: PricePoint[] = priced.map((d) => ({
    day: d.day,
    index: dayNumber(d.day) - first,
    price: d.prices[finish],
  }));

  const segments: PricePoint[][] = [];
  for (const p of points) {
    const run = segments[segments.length - 1];
    const prev = run?.[run.length - 1];
    if (run && prev && p.index - prev.index === 1) run.push(p);
    else segments.push([p]);
  }

  const prices = points.map((p) => p.price);
  return {
    finish,
    points,
    segments,
    span: points[points.length - 1].index + 1,
    min: Math.min(...prices),
    max: Math.max(...prices),
    latest: points[points.length - 1],
  };
}
