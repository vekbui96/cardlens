import { isBaseNumber } from "../../models/setCompletion.ts";
import { finishLabel } from "../../models/finishes.ts";
import { formatUsd } from "../../utils/format.ts";

export interface MissingListSlot {
  collectorNumber: string;
  finish: string;
  held: boolean;
  excluded: boolean;
  card: { name: string };
}

/** One line of a pasted list: "Name #12 (Reverse Holo) - $1.50", or "unpriced". USD only. */
export function missingLine(
  name: string,
  collectorNumber: string,
  finish: string,
  price: number | null | undefined,
): string {
  const priced = typeof price === "number" && Number.isFinite(price) && price > 0;
  const finishText = finish === "normal" ? "" : ` (${finishLabel(finish)})`;
  return `${name} #${collectorNumber}${finishText} - ${priced ? formatUsd(price) : "unpriced"}`;
}

/**
 * The set's want list as plain text, for pasting into a chat.
 *
 * Same rule as `costToFinish`: a printing is missing when it is neither held nor
 * excluded, so an excluded one is never listed and not part of the "of N" total.
 * An unpriced printing says so rather than showing a made-up number.
 */
export function missingListText(
  slots: readonly MissingListSlot[],
  priceFor: (collectorNumber: string, finish: string) => number | undefined,
  setName: string,
  /** Set for a base-set chase: only base numbers are listed, and the header says so. */
  baseTotal?: number,
): { text: string; count: number } {
  const inGoal =
    baseTotal === undefined ? slots : slots.filter((s) => isBaseNumber(s.collectorNumber, baseTotal));
  const wanted = inGoal.filter((s) => !s.excluded);
  const missing = wanted.filter((s) => !s.held);
  if (missing.length === 0) return { text: "", count: 0 };
  const lines = missing.map((s) =>
    missingLine(s.card.name, s.collectorNumber, s.finish, priceFor(s.collectorNumber, s.finish)),
  );
  const title = baseTotal === undefined ? setName : `${setName} (base set)`;
  return {
    text: [`${title}: missing ${missing.length} of ${wanted.length}`, ...lines].join("\n"),
    count: missing.length,
  };
}
