import { VersionedStore } from "./versioned.ts";
import { isWatchCardId, MAX_WATCHED } from "../models/priceWatch.ts";

/**
 * Price watch (#405, slice 1 #433): the cards this device watches and the one
 * movement threshold it alerts on.
 *
 * Device-local. The key is `cardlens:v1:price-watch:v1`; the trailing `:v1`
 * versions this value alone. It is not part of sync and not a cache
 * (`evictCaches` leaves it alone). The ids are also pushed to the server
 * (services/priceWatch.ts) so its daily job knows which cards to record, but
 * this store is the list the app shows. Reads are corruption-safe and migrate
 * on read; writes are best-effort.
 */
export const PRICE_WATCH_KEY = "price-watch:v1";

export { MAX_WATCHED };
/** Percent move a watched card needs before Home mentions it (slice 2 adds the input). */
export const DEFAULT_THRESHOLD = 10;
export const MIN_THRESHOLD = 1;
export const MAX_THRESHOLD = 100;

export interface PriceWatchState {
  v: 1;
  /** Watched card ids, oldest first. At most MAX_WATCHED. */
  cards: string[];
  /** Whole percent, MIN_THRESHOLD..MAX_THRESHOLD. */
  threshold: number;
}

export const EMPTY_PRICE_WATCH: PriceWatchState = { v: 1, cards: [], threshold: DEFAULT_THRESHOLD };

function parseThreshold(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_THRESHOLD;
  const whole = Math.round(raw);
  return whole < MIN_THRESHOLD || whole > MAX_THRESHOLD ? DEFAULT_THRESHOLD : whole;
}

/**
 * Never throws; anything unrecognisable becomes empty, bad ids are dropped,
 * duplicates collapse, and a list over the cap keeps its first MAX_WATCHED.
 */
export function parsePriceWatch(raw: unknown): PriceWatchState {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { ...EMPTY_PRICE_WATCH, cards: [] };
  const o = raw as Record<string, unknown>;
  const cards = Array.isArray(o.cards)
    ? [...new Set(o.cards.filter(isWatchCardId))].slice(0, MAX_WATCHED)
    : [];
  return { v: 1, cards, threshold: parseThreshold(o.threshold) };
}

let defaultStore: VersionedStore | null = null;
function store(given?: VersionedStore): VersionedStore {
  if (given) return given;
  defaultStore ??= new VersionedStore();
  return defaultStore;
}

export function readPriceWatch(given?: VersionedStore): PriceWatchState {
  try {
    return parsePriceWatch(store(given).read<unknown>(PRICE_WATCH_KEY, (_v): _v is unknown => true, null));
  } catch {
    return parsePriceWatch(null);
  }
}

export function writePriceWatch(state: PriceWatchState, given?: VersionedStore): boolean {
  try {
    return store(given).write(PRICE_WATCH_KEY, parsePriceWatch(state));
  } catch {
    return false;
  }
}

export function isWatching(state: PriceWatchState, cardId: string): boolean {
  return state.cards.includes(cardId);
}

export function isWatchFull(state: PriceWatchState): boolean {
  return state.cards.length >= MAX_WATCHED;
}

/** Watch one card. Pure; watching it twice keeps one entry, and a full list is returned unchanged. */
export function watchCard(state: PriceWatchState, cardId: string): PriceWatchState {
  if (isWatching(state, cardId) || isWatchFull(state) || !isWatchCardId(cardId)) return state;
  return { ...state, cards: [...state.cards, cardId] };
}

export function unwatchCard(state: PriceWatchState, cardId: string): PriceWatchState {
  return { ...state, cards: state.cards.filter((c) => c !== cardId) };
}

export function setThreshold(state: PriceWatchState, threshold: number): PriceWatchState {
  return { ...state, threshold: parseThreshold(threshold) };
}
