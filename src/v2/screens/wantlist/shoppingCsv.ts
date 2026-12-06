import { cell } from "../../../models/ownedCsv.ts";
import { finishLabel } from "../../../models/finishes.ts";
import type { ShoppingList } from "./shopping.ts";

/** What the price cell says when no price is known: unknown is not zero. */
export const CSV_UNPRICED = "unpriced";

/**
 * The shopping list as CSV, in the order the screen shows it: priced cards,
 * most expensive first, then the unpriced ones. Quoting and formula safety are
 * `cell`'s, as for the owned-cards file.
 */
export function shoppingToCsv(list: ShoppingList, notLoaded: readonly string[] = []): string {
  const lines = ["name,set,number,printing,price_usd"];
  for (const e of [...list.priced, ...list.unpriced]) {
    lines.push(
      [
        cell(e.name),
        cell(e.setName),
        cell(e.collectorNumber),
        cell(finishLabel(e.finish)),
        typeof e.price === "number" && Number.isFinite(e.price) && e.price > 0
          ? e.price.toFixed(2)
          : CSV_UNPRICED,
      ].join(","),
    );
  }
  // A partial list says so in the file too, as the copied text does.
  if (notLoaded.length > 0) {
    lines.push(cell(`Not included: ${notLoaded.join(", ")} could not be loaded`));
  }
  return lines.join("\r\n") + "\r\n";
}

/** `cardlens-shopping-2026-12-06.csv`, from the local date. */
export function shoppingCsvFileName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `cardlens-shopping-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.csv`;
}
