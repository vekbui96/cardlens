import { setIdFromCardId } from "../../../utils/cardId.ts";
import { formatUsd } from "../../../utils/format.ts";
import { missingLine } from "../../../web/sets/missingListText.ts";
import type { WantFilters } from "./wantFilters.ts";

/** One card on the shopping list. */
export interface ShoppingEntry {
  cardId: string;
  name: string;
  setName: string;
  collectorNumber: string;
  finish: string;
  /** USD market price, or null when none is known (never guessed). */
  price: number | null;
  /** For single wanted cards, so the rarity filter can apply; absent when unknown. */
  rarity?: string;
}

/**
 * Single wanted cards narrowed by the Want list's Set and rarity filters. As for
 * set cards, an unknown rarity does not match a rarity filter.
 */
export function filterSingles(
  entries: readonly ShoppingEntry[],
  { setId, rarities }: Pick<WantFilters, "setId" | "rarities">,
): ShoppingEntry[] {
  return entries.filter(
    (e) =>
      (setId === null || setIdFromCardId(e.cardId) === setId) &&
      (rarities.length === 0 || (e.rarity !== undefined && rarities.includes(e.rarity))),
  );
}

export interface SetOption {
  setId: string;
  setName: string;
}

/** The Set menu's choices: the `listed` sets, then each other set a single wanted card is from, once. */
export function withSingleSets(listed: readonly SetOption[], singles: readonly ShoppingEntry[]): SetOption[] {
  const byId = new Map<string, SetOption>(listed.map((s) => [s.setId, s]));
  for (const { cardId, setName } of singles) {
    const setId = setIdFromCardId(cardId);
    if (!byId.has(setId)) byId.set(setId, { setId, setName });
  }
  return [...byId.values()];
}

/** The rarity chips: those `present`, then the single wanted cards' own within the chosen set, once each. */
export function withSingleRarities(
  present: readonly string[],
  singles: readonly ShoppingEntry[],
  setId: string | null,
): string[] {
  const seen = new Set(present);
  for (const { rarity } of filterSingles(singles, { setId, rarities: [] })) if (rarity) seen.add(rarity);
  return [...seen];
}

/**
 * The `picked` rarities that a single wanted card has and no set card does
 * (`setRarities`). Only Shopping view filters the singles among the set cards,
 * so outside it these would empty every set list.
 */
export function singleOnlyRarities(
  picked: readonly string[],
  setRarities: readonly string[],
  singles: readonly ShoppingEntry[],
): string[] {
  return picked.filter((r) => !setRarities.includes(r) && singles.some((e) => e.rarity === r));
}

export interface ShoppingList {
  /** Most expensive first. */
  priced: ShoppingEntry[];
  unpriced: ShoppingEntry[];
  /** Sum of the priced cards, rounded to cents. */
  total: number;
}

const cents = (n: number): number => Math.round(n * 100) / 100;
/** A sum or budget: zero is a real amount here, where `formatUsd` reads it as a missing price. */
export const amount = (n: number): string => (n === 0 ? "$0.00" : formatUsd(n));
const sum = (entries: readonly ShoppingEntry[]): number =>
  cents(entries.reduce((n, e) => n + (e.price ?? 0), 0));
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const hasPrice = (e: ShoppingEntry): boolean =>
  typeof e.price === "number" && Number.isFinite(e.price) && e.price > 0;

/** A card listed twice (missing from a set and wanted on its own) counts once; the first wins. */
export function buildShopping(entries: readonly ShoppingEntry[]): ShoppingList {
  const seen = new Map<string, ShoppingEntry>();
  for (const entry of entries) if (!seen.has(entry.cardId)) seen.set(entry.cardId, entry);
  const all = [...seen.values()];
  const priced = all.filter(hasPrice).sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
  return { priced, unpriced: all.filter((e) => !hasPrice(e)), total: sum(priced) };
}

/** What the ticked cards add up to. Unpriced cards cannot be ticked and never count. */
export function pickedTotal(
  list: ShoppingList,
  picked: ReadonlySet<string>,
): { count: number; total: number } {
  const chosen = list.priced.filter((e) => picked.has(e.cardId));
  return { count: chosen.length, total: sum(chosen) };
}

/** What has not arrived: failed or still loading. */
export interface WaitingSources {
  /** The set list itself, so no set's cards are known. */
  setListMissing: boolean;
  /** Listed sets with no cards yet. */
  sets: ReadonlyArray<{ setId: string; setName: string }>;
  /** Single wanted cards with no result. */
  cards: readonly string[];
}

export const NOTHING_WAITING: WaitingSources = { setListMissing: false, sets: [], cards: [] };

/**
 * Ticked cards that are not in `all` because their data has not arrived. A tick
 * that is gone from a loaded set (the card is owned now) is not one.
 */
export function unloadedPicks(
  all: ShoppingList,
  picked: ReadonlySet<string>,
  waiting: WaitingSources,
): number {
  const listed = new Set([...all.priced, ...all.unpriced].map((e) => e.cardId));
  // A card the catalog does not name is listed under its set's name instead of its id.
  const sources = new Set(waiting.sets.flatMap((s) => [s.setId, s.setName]));
  return [...picked].filter(
    (id) =>
      !listed.has(id) &&
      (waiting.setListMissing || waiting.cards.includes(id) || sources.has(setIdFromCardId(id))),
  ).length;
}

export const unloadedLine = (n: number): string =>
  `${plural(n, "pick", "picks")} not loaded, not in the total`;

/**
 * The header's count of single wanted cards, e.g. "plus 3 wanted cards · $42.10 · 1 unpriced".
 * `pending` and `failed` cards are not in `list`, so the sum then says it is partial.
 * Null when no card counts.
 */
export function wantedLine(
  list: ShoppingList,
  pending: number,
  failed: number,
  lead: "" | "plus " = "",
): string | null {
  const count = list.priced.length + list.unpriced.length;
  if (count === 0 && pending === 0 && failed === 0) return null;
  const more = count > 0 ? "more " : "";
  const waiting = [
    pending > 0 ? `${pending} ${more}still loading` : null,
    failed > 0 ? `${failed} ${more}could not be loaded` : null,
  ].filter(Boolean);
  if (count === 0) return `${lead}wanted cards: ${waiting.join(" · ")}`;
  const partial = waiting.length > 0 ? " so far" : "";
  return [
    `${lead}${plural(count, "wanted card", "wanted cards")}`,
    list.priced.length > 0 ? `${amount(list.total)}${partial}` : null,
    list.unpriced.length > 0 ? `${list.unpriced.length} unpriced` : null,
    ...waiting,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The ticked cards the filters leave off `shown`; `all` is the list before filtering. */
function hiddenEntries(shown: ShoppingList, all: ShoppingList, picked: ReadonlySet<string>): ShoppingEntry[] {
  const listed = new Set(shown.priced.map((e) => e.cardId));
  return all.priced.filter((e) => picked.has(e.cardId) && !listed.has(e.cardId));
}

export function hiddenPicks(shown: ShoppingList, all: ShoppingList, picked: ReadonlySet<string>): number {
  return hiddenEntries(shown, all, picked).length;
}

/** A typed USD amount ("150", "$1,000.50"), or null when it is not one. */
export function parseBudget(typed: string): number | null {
  const text = typed
    .trim()
    .replace(/^\$/, "")
    .replace(/,(?=\d{3}(\D|$))/g, "");
  return /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(text) ? Number(text) : null;
}

/** "$20.00 left of $100.00", or how far over. `partial`: `spent` is short of some picks. */
export function budgetLine(budget: number, spent: number, partial = false): string {
  const left = cents(budget - spent);
  return left < 0
    ? `${partial ? "at least " : ""}${amount(-left)} over the ${amount(budget)} budget`
    : `${partial ? "at most " : ""}${amount(left)} left of ${amount(budget)}`;
}

const line = (e: ShoppingEntry): string =>
  `${missingLine(e.name, e.collectorNumber, e.finish, e.price)} · ${e.setName}`;

/** The shopping list as plain text, for a card show. `notLoaded` keeps a partial list from passing as full. */
export function shoppingText(
  list: ShoppingList,
  picked: ReadonlySet<string>,
  budget: number | null,
  notLoaded: readonly string[] = [],
  /** The list before filtering: a pick a filter hides still counts. */
  all: ShoppingList = list,
  /** Picks whose card has not loaded, so the sums are partial. */
  unloaded = 0,
): string {
  const blocks: string[] = ["Shopping list"];
  if (list.priced.length > 0) blocks.push(list.priced.map(line).join("\n"));
  if (list.unpriced.length > 0) {
    blocks.push(
      [`Unpriced (${list.unpriced.length}), not in the total:`, ...list.unpriced.map(line)].join("\n"),
    );
  }
  const summary = [
    `Total: ${amount(list.total)} for ${plural(list.priced.length, "priced card", "priced cards")}`,
  ];
  const chosen = pickedTotal(all, picked);
  const hidden = hiddenEntries(list, all, picked);
  if (chosen.count > 0) {
    const note = hidden.length > 0 ? ` (${hidden.length} hidden by filters)` : "";
    summary.push(`Picked: ${plural(chosen.count, "card", "cards")}, ${amount(chosen.total)}${note}`);
  }
  if (unloaded > 0) summary.push(unloadedLine(unloaded));
  if (budget !== null) summary.push(`Budget: ${budgetLine(budget, chosen.total, unloaded > 0)}`);
  blocks.push(summary.join("\n"));
  if (hidden.length > 0) blocks.push(["Picked, hidden by filters:", ...hidden.map(line)].join("\n"));
  if (notLoaded.length > 0) blocks.push(`Not included: ${notLoaded.join(", ")} could not be loaded`);
  return blocks.join("\n\n");
}
