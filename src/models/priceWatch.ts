/**
 * Price watch (#405, slice 1 #433): the shape both halves agree on.
 *
 * The device keeps the watch list (src/storage/priceWatch.ts) and pushes the ids
 * to the server, which records one USD market price per printing per day for
 * each watched card (server/priceWatch.ts). This file is the wire contract and
 * the validators both sides use, so the server and the history line (slice 3)
 * cannot drift on what a "day" is.
 *
 * Shared with the server through `tsconfig.node.json`; imports nothing.
 *
 * ## `GET /api/value-history/watch` (owner, sync token)
 *
 * ```json
 * {
 *   "version": 1,
 *   "currency": "USD",
 *   "watched": ["sv3-223", "base1-4"],
 *   "cards": {
 *     "sv3-223": [
 *       { "day": "2026-12-14", "prices": { "normal": 1.23, "reverse": 2.5 }, "at": 1765700000000 }
 *     ]
 *   }
 * }
 * ```
 *
 * - `watched`: the ids the server records, as the device last sent them.
 * - `cards`: per card, one entry per server-local day, oldest first. Only
 *   priced printings appear in `prices`; a day where nothing was priced has no
 *   entry (never 0, never invented). A card may have history after it stops
 *   being watched, and none at all on the day it starts.
 *
 * ## `POST /api/value-history/watch` (owner, sync token)
 *
 * Body `{ "watched": string[] }` replaces the list (at most `MAX_WATCHED` valid
 * card ids, duplicates collapsed). Answers the same body as GET. POST rather
 * than PUT because the server's CORS policy allows no PUT.
 */

export const PRICE_WATCH_VERSION = 1;
export const PRICE_WATCH_CURRENCY = "USD";
/** Most cards one device may watch; the server refuses more. */
export const MAX_WATCHED = 50;
/** Most days kept per card (a little over a year); the oldest go first. */
export const MAX_DAYS = 400;

export interface PriceDay {
  /** Server-local calendar day, `YYYY-MM-DD`. One entry per day. */
  day: string;
  /** Printing (finish) -> USD market price. Only priced printings; never empty. */
  prices: Record<string, number>;
  /** Epoch ms when the prices were read. */
  at: number;
}

export interface PriceWatchBody {
  version: typeof PRICE_WATCH_VERSION;
  currency: typeof PRICE_WATCH_CURRENCY;
  watched: string[];
  cards: Record<string, PriceDay[]>;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A pokemontcg.io card id: `<setId>-<number>`, e.g. `sv3-223`, `swshp-SWSH001`. */
const CARD_ID_RE = /^[A-Za-z0-9.]+(?:-[A-Za-z0-9.]+)+$/;
const MAX_ID_LENGTH = 64;
const MAX_FINISH_LENGTH = 40;

export function isWatchCardId(v: unknown): v is string {
  return typeof v === "string" && v.length <= MAX_ID_LENGTH && CARD_ID_RE.test(v);
}

/** One day, or null when anything about it is off. Bad single prices are dropped. */
export function parsePriceDay(raw: unknown): PriceDay | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { day, prices, at } = raw as Record<string, unknown>;
  if (typeof day !== "string" || !DAY_RE.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)))
    return null;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0) return null;
  if (typeof prices !== "object" || prices === null || Array.isArray(prices)) return null;
  const out: Record<string, number> = {};
  for (const [finish, price] of Object.entries(prices as Record<string, unknown>)) {
    if (finish === "" || finish.length > MAX_FINISH_LENGTH) continue;
    // Zero is not a price: absent means unknown.
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) continue;
    out[finish] = price;
  }
  if (Object.keys(out).length === 0) return null;
  return { day, prices: out, at };
}

/**
 * Whether `next` should replace `current` for the same day: only when it prices
 * strictly more printings, the value-history rule. A later run that met an
 * upstream failure must not overwrite a good earlier reading.
 */
export function betterDay(next: PriceDay, current: PriceDay): boolean {
  return Object.keys(next.prices).length > Object.keys(current.prices).length;
}

/** Days for one card: valid, one per day (the better one), oldest first, capped. */
export function parsePriceDays(raw: unknown): PriceDay[] {
  if (!Array.isArray(raw)) return [];
  const byDay = new Map<string, PriceDay>();
  for (const r of raw) {
    const d = parsePriceDay(r);
    if (!d) continue;
    const existing = byDay.get(d.day);
    if (!existing || betterDay(d, existing)) byDay.set(d.day, d);
  }
  const days = [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return days.length > MAX_DAYS ? days.slice(days.length - MAX_DAYS) : days;
}

/**
 * Watched ids as the write route accepts them: deduplicated, in order. Null when
 * it is not a list, any entry is not a card id, or there are more than the cap.
 */
export function parseWatchedIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || !raw.every(isWatchCardId)) return null;
  const ids = [...new Set(raw)];
  return ids.length > MAX_WATCHED ? null : ids;
}

/**
 * The GET body, as the client reads it. Null for anything this build does not
 * understand (another version, not an object); bad entries inside a known
 * version are dropped, never fatal.
 */
export function parsePriceWatchBody(raw: unknown): PriceWatchBody | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { version, watched, cards } = raw as Record<string, unknown>;
  if (version !== PRICE_WATCH_VERSION) return null;
  const ids = Array.isArray(watched) ? [...new Set(watched.filter(isWatchCardId))] : [];
  const out: Record<string, PriceDay[]> = {};
  if (typeof cards === "object" && cards !== null && !Array.isArray(cards)) {
    for (const [cardId, days] of Object.entries(cards as Record<string, unknown>)) {
      if (!isWatchCardId(cardId)) continue;
      const parsed = parsePriceDays(days);
      if (parsed.length > 0) out[cardId] = parsed;
    }
  }
  return { version: PRICE_WATCH_VERSION, currency: PRICE_WATCH_CURRENCY, watched: ids, cards: out };
}
