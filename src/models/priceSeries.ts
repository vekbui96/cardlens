import type { PriceDay } from "./priceWatch.ts";

/**
 * One watched card's recorded prices as a line (#405 slice 3, #435).
 *
 * The server writes one entry per day, and only for days where something was
 * priced. A day with no entry is a gap in the line, never a zero and never a
 * guess. Prices are per printing (finish): the line follows one printing, the
 * one whose price the screen shows as the market price. Only when that printing
 * has no line yet does it follow the one with the most recorded days instead,
 * and the panel says so.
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

function daysPriced(days: PriceDay[], finish: string): number {
  return days.filter((d) => typeof d.prices[finish] === "number").length;
}

/**
 * The printing the panel follows: `preferred` (the one behind the market price
 * on the same screen) whenever it has a line, else any printing that has one,
 * else whatever has been recorded.
 */
export function chooseFinish(days: PriceDay[], preferred?: string): string | null {
  const most = pickFinish(days);
  if (preferred === undefined || most === null) return most;
  const own = daysPriced(days, preferred);
  if (own >= MIN_DAYS) return preferred;
  return own > 0 && daysPriced(days, most) < MIN_DAYS ? preferred : most;
}

export interface RecordedPrice {
  finish: string;
  day: string;
  price: number;
  /** How many days this printing has a recorded price for. */
  count: number;
}

/** The newest recorded price of one printing, or null when it has none. */
export function lastRecorded(days: PriceDay[], finish: string | null): RecordedPrice | null {
  if (finish === null) return null;
  let last: PriceDay | null = null;
  for (const d of days) {
    if (typeof d.prices[finish] === "number" && (last === null || d.day > last.day)) last = d;
  }
  return last && { finish, day: last.day, price: last.prices[finish], count: daysPriced(days, finish) };
}

/**
 * Null when there is nothing to draw (no days, or fewer than `MIN_DAYS` priced
 * days for the printing): the panel says when the line will appear.
 */
export function buildPriceSeries(days: PriceDay[], preferred?: string): PriceSeries | null {
  const finish = chooseFinish(days, preferred);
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
