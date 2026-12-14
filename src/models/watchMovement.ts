import { windowChangePct, type EurAverages } from "./movement.ts";

/**
 * Price watch movement (#405, slice 2 #434): one watched card's 7 and 30 day
 * change, as percents only. EUR averages are read here and never returned, so
 * they cannot reach the screen or be added to a USD price.
 */
export interface WatchChange {
  /** avg1 against avg7, or undefined under the cheap-card floor or without averages. */
  pct7?: number;
  /** avg1 against avg30, same rule. */
  pct30?: number;
}

/** Both windows' change for one printing, with the same floor `topMovers` uses. */
export function watchChange(eur: EurAverages | undefined): WatchChange {
  const pct7 = windowChangePct(eur, 7);
  const pct30 = windowChangePct(eur, 30);
  return {
    ...(pct7 !== undefined ? { pct7 } : {}),
    ...(pct30 !== undefined ? { pct30 } : {}),
  };
}

/**
 * Whether a card moved at least `threshold` percent in either window, up or
 * down. A window with no figure never counts.
 */
export function crossedThreshold(change: WatchChange, threshold: number): boolean {
  return [change.pct7, change.pct30].some((p) => p !== undefined && Math.abs(p) >= threshold);
}

/** How many of these watched cards moved past the threshold; unknown cards do not count. */
export function movedCount(changes: readonly (WatchChange | undefined)[], threshold: number): number {
  return changes.filter((c) => c !== undefined && crossedThreshold(c, threshold)).length;
}

/** The Home row's line. */
export function movedLine(count: number, threshold: number): string {
  return `${count} watched ${count === 1 ? "card" : "cards"} moved ${threshold}% or more`;
}
