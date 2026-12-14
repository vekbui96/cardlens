import { Router, type RequestHandler } from "express";
import { readStoreFile, writeFileAtomic } from "./storeFile.ts";
import { localDay, type ValuationSources } from "./valueHistory.ts";
import { buildPrintingIndex, type SetPrintingIndex } from "../src/models/printingIndex.ts";
import { collectorNumberFromCardId, marketPrice } from "../src/models/marketPrice.ts";
import { canonicalFinish, type Finish } from "../src/models/finishes.ts";
import {
  MAX_DAYS,
  MAX_WATCHED,
  PRICE_WATCH_CURRENCY,
  PRICE_WATCH_VERSION,
  betterDay,
  isWatchCardId,
  parsePriceDays,
  parseWatchedIds,
  type PriceDay,
  type PriceWatchBody,
} from "../src/models/priceWatch.ts";

/**
 * Price watch (#405 slice 1, #433): one USD price per printing per day for each
 * card a device watches. The wire shape is src/models/priceWatch.ts.
 *
 * NEW STORED DATA, so it follows value history's care, in a file of its own:
 * - `price-watch.json` beside `value-history.json` (PRICE_WATCH_FILE overrides).
 *   It is deliberately NOT in SQLite: no schema change, so an older image can
 *   still open the database and a redeploy can always roll back. Only the owner
 *   process (or `all`) reads or writes it;
 * - nothing here reads or writes the collection, binders, shares or metrics;
 * - writes go temp -> fsync -> rename (storeFile.ts);
 * - a file this code cannot read (corrupt, or a future version) is NEVER
 *   overwritten: the store refuses reads and writes (503) and says so in the log;
 * - capped: `MAX_WATCHED` watched cards, `MAX_DAYS` days a card, and history for
 *   at most `MAX_HISTORY_CARDS` cards (unwatched cards whose last day is oldest
 *   go first). About 100 bytes a day a card: well under 2 MB at every cap.
 */

/** Cards with kept history, watched or not; re-watching a card keeps its past. */
export const MAX_HISTORY_CARDS = 200;

interface PriceWatchState {
  watched: string[];
  cards: Record<string, PriceDay[]>;
}

export type ParsedPriceWatch =
  { ok: true; state: PriceWatchState; dropped: number } | { ok: false; reason: string };

/** The whole file. Bad entries inside a known version are dropped and counted; the rest refuses. */
export function parsePriceWatchFile(raw: unknown): ParsedPriceWatch {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { ok: false, reason: "not an object" };
  const { version, watched, cards } = raw as Record<string, unknown>;
  if (version !== PRICE_WATCH_VERSION) return { ok: false, reason: `unknown version ${String(version)}` };
  if (!Array.isArray(watched)) return { ok: false, reason: "watched is not an array" };
  if (typeof cards !== "object" || cards === null || Array.isArray(cards))
    return { ok: false, reason: "cards is not an object" };
  let dropped = 0;
  const ids = [...new Set(watched.filter(isWatchCardId))];
  dropped += watched.length - ids.length;
  if (ids.length > MAX_WATCHED) dropped += ids.length - MAX_WATCHED;
  const out: Record<string, PriceDay[]> = {};
  for (const [cardId, days] of Object.entries(cards as Record<string, unknown>)) {
    if (!isWatchCardId(cardId) || !Array.isArray(days)) {
      dropped += 1;
      continue;
    }
    const parsed = parsePriceDays(days);
    dropped += days.length - parsed.length;
    if (parsed.length > 0) out[cardId] = parsed;
  }
  return { ok: true, state: { watched: ids.slice(0, MAX_WATCHED), cards: out }, dropped };
}

/** Add or replace one day for one card under the better-day rule. Pure. */
export function upsertDay(days: PriceDay[], next: PriceDay): { days: PriceDay[]; changed: boolean } {
  const i = days.findIndex((d) => d.day === next.day);
  if (i >= 0) {
    if (!betterDay(next, days[i] as PriceDay)) return { days, changed: false };
    const out = days.slice();
    out[i] = next;
    return { days: out, changed: true };
  }
  const out = [...days, next].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return { days: out.length > MAX_DAYS ? out.slice(out.length - MAX_DAYS) : out, changed: true };
}

/** Keep history for at most MAX_HISTORY_CARDS cards; watched cards are never dropped. Pure. */
export function pruneHistory(state: PriceWatchState): PriceWatchState {
  const ids = Object.keys(state.cards);
  if (ids.length <= MAX_HISTORY_CARDS) return state;
  const watched = new Set(state.watched);
  const lastDay = (id: string) => state.cards[id]?.at(-1)?.day ?? "";
  const unwatched = ids.filter((id) => !watched.has(id)).sort((a, b) => (lastDay(a) < lastDay(b) ? -1 : 1));
  const drop = new Set(unwatched.slice(0, ids.length - MAX_HISTORY_CARDS));
  const cards: Record<string, PriceDay[]> = {};
  for (const id of ids) if (!drop.has(id)) cards[id] = state.cards[id] as PriceDay[];
  return { watched: state.watched, cards };
}

function toBody(state: PriceWatchState): PriceWatchBody {
  return {
    version: PRICE_WATCH_VERSION,
    currency: PRICE_WATCH_CURRENCY,
    watched: state.watched,
    cards: state.cards,
  };
}

export type WriteResult = "ok" | "unavailable" | "write_failed";

export class PriceWatchStore {
  private state: PriceWatchState | null = null;
  /** Set when the file on disk could not be understood. Nothing is written then. */
  private refused: string | null = null;

  /**
   * Opens nothing until first used, so a process that never serves the routes or
   * runs the job (the public role) never reads the file.
   */
  constructor(readonly filePath: string) {}

  private ensure(): PriceWatchState | null {
    if (this.state || this.refused) return this.state;
    const read = readStoreFile(this.filePath);
    if (read.kind === "missing") {
      this.state = { watched: [], cards: {} };
      return this.state;
    }
    const parsed =
      read.kind === "ok" ? parsePriceWatchFile(read.value) : { ok: false as const, reason: read.reason };
    if (!parsed.ok) {
      this.refused = parsed.reason;
      console.error(
        `[cardlens] !!! price watch REFUSED: ${this.filePath} is ${parsed.reason}. ` +
          `The file is left untouched; /api/value-history/watch answers 503 and nothing is recorded ` +
          `until it is repaired or moved aside and the service restarted.`,
      );
      return null;
    }
    if (parsed.dropped > 0) console.warn(`[cardlens] price watch: ignored ${parsed.dropped} bad entr(ies)`);
    this.state = parsed.state;
    return this.state;
  }

  get unavailableReason(): string | null {
    this.ensure();
    return this.refused;
  }

  /** The GET body, or null while the file is refused. */
  body(): PriceWatchBody | null {
    const s = this.ensure();
    return s ? toBody(s) : null;
  }

  watched(): string[] {
    return this.ensure()?.watched ?? [];
  }

  private save(next: PriceWatchState): WriteResult {
    try {
      writeFileAtomic(this.filePath, JSON.stringify(toBody(next)));
      this.state = next;
      return "ok";
    } catch (err) {
      console.warn(`[cardlens] price watch write failed:`, err);
      return "write_failed";
    }
  }

  /** Replace the watched ids (already validated by parseWatchedIds). History is kept. */
  setWatched(ids: string[]): WriteResult {
    const s = this.ensure();
    if (!s) return "unavailable";
    const watched = ids.slice(0, MAX_WATCHED);
    if (watched.length === s.watched.length && watched.every((id, i) => s.watched[i] === id)) return "ok";
    return this.save(pruneHistory({ watched, cards: s.cards }));
  }

  /** Record a day for each card, one write for all. Returns how many cards changed. Never throws. */
  record(days: ReadonlyMap<string, PriceDay>): number {
    const s = this.ensure();
    if (!s) return 0;
    const cards = { ...s.cards };
    let changed = 0;
    for (const [cardId, day] of days) {
      const result = upsertDay(cards[cardId] ?? [], day);
      if (!result.changed) continue;
      cards[cardId] = result.days;
      changed += 1;
    }
    if (changed === 0) return 0;
    return this.save(pruneHistory({ watched: s.watched, cards })) === "ok" ? changed : 0;
  }
}

/** pokemontcg.io price keys back to this app's printings (models/catalogPrice.ts, inverted). */
const PRICE_KEY_TO_FINISH: Record<string, Finish> = {
  normal: "normal",
  holofoil: "holo",
  reverseHolofoil: "reverse",
  firstEditionHolofoil: "firstEdition",
};

function numberForms(collectorNumber: string): string[] {
  return [collectorNumber, collectorNumber.replace(/^0+(?=\d)/, ""), collectorNumber.padStart(3, "0")];
}

/** Every printing either source knows for one card, canonical and deduplicated. */
function finishesOf(index: SetPrintingIndex | null, catalog: Map<string, number>, cardId: string): Finish[] {
  const out = new Set<Finish>();
  const number = collectorNumberFromCardId(cardId);
  if (index) {
    for (const form of numberForms(number)) {
      for (const f of index.byNumber[form] ?? []) out.add(canonicalFinish(f));
    }
  }
  for (const [key, finish] of Object.entries(PRICE_KEY_TO_FINISH)) {
    if (catalog.has(`${cardId}|${key}`)) out.add(finish);
  }
  return [...out];
}

export function setIdOf(cardId: string): string {
  return cardId.slice(0, cardId.lastIndexOf("-"));
}

export interface WatchPricing {
  /** A day for every watched card with at least one priced printing. */
  days: Map<string, PriceDay>;
  /** Cards whose sources answered but priced nothing: no entry today. */
  unpriced: string[];
  /** Cards in a set where a source failed: worth retrying later today. */
  retry: string[];
}

/**
 * Today's price for each card, by the SAME rule Home uses (`marketPrice`:
 * TCGdex's price for the printing, else pokemontcg.io's), through the same
 * sources the value-history job reads. Each set is loaded once, and one set
 * failing costs only its own cards (partial results).
 */
export async function priceWatchedCards(
  cardIds: string[],
  sources: ValuationSources,
  now: number,
): Promise<WatchPricing> {
  const bySet = new Map<string, string[]>();
  for (const id of cardIds) {
    const setId = setIdOf(id);
    bySet.set(setId, [...(bySet.get(setId) ?? []), id]);
  }
  const day = localDay(now);
  const result: WatchPricing = { days: new Map(), unpriced: [], retry: [] };

  const setIds = [...bySet.keys()].sort();
  let next = 0;
  const worker = async () => {
    while (next < setIds.length) {
      const setId = setIds[next++] as string;
      const [printings, catalogRaw] = await Promise.all([
        sources.printings(setId).catch(() => null),
        sources.catalogPrices(setId).catch(() => null),
      ]);
      const failed = printings === null || catalogRaw === null;
      const index = buildPrintingIndex(printings);
      const catalog = new Map(Object.entries(catalogRaw ?? {}));
      for (const cardId of bySet.get(setId) ?? []) {
        const prices: Record<string, number> = {};
        for (const finish of finishesOf(index, catalog, cardId)) {
          const price = marketPrice(index, catalog, cardId, collectorNumberFromCardId(cardId), finish);
          if (price !== undefined && Number.isFinite(price) && price > 0) prices[finish] = price;
        }
        if (Object.keys(prices).length > 0) result.days.set(cardId, { day, prices, at: now });
        else if (!failed) result.unpriced.push(cardId);
        if (failed) result.retry.push(cardId);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, setIds.length) }, worker));
  return result;
}

/**
 * The daily record: on boot, then hourly, beside the value-history job. A card
 * is done for the day once its set's sources both answered (priced or not);
 * until then each run retries it, and a better-covered reading replaces an
 * earlier one. A card watched mid-day is picked up by the next run.
 */
export class PriceWatchJob {
  /** cardId -> the day it was finished. */
  private finished = new Map<string, string>();
  private running = false;

  constructor(
    private readonly store: PriceWatchStore,
    private readonly sources: ValuationSources,
    private readonly clock: () => number = Date.now,
  ) {}

  async tick(): Promise<"skipped" | "recorded" | "unchanged" | "empty"> {
    if (this.running || this.store.unavailableReason) return "skipped";
    const now = this.clock();
    const day = localDay(now);
    const pending = this.store.watched().filter((id) => this.finished.get(id) !== day);
    if (pending.length === 0) return "empty";
    this.running = true;
    try {
      const { days, unpriced, retry } = await priceWatchedCards(pending, this.sources, now);
      const changed = this.store.record(days);
      const again = new Set(retry);
      for (const id of pending) if (!again.has(id)) this.finished.set(id, day);
      console.log(
        `[cardlens] price watch ${day}: ${days.size}/${pending.length} card(s) priced` +
          `${unpriced.length ? `, ${unpriced.length} unpriced` : ""}` +
          `${retry.length ? `, ${retry.length} to retry (a source failed)` : ""} — ${changed} recorded`,
      );
      return changed > 0 ? "recorded" : "unchanged";
    } catch (err) {
      console.warn(`[cardlens] price watch run failed:`, err);
      return "skipped";
    } finally {
      this.running = false;
    }
  }

  /** First run shortly after boot, then hourly. Timers never hold the process open. */
  start(firstDelayMs = 90_000, everyMs = 60 * 60_000): void {
    setTimeout(() => void this.tick(), firstDelayMs).unref();
    setInterval(() => void this.tick(), everyMs).unref();
  }

  /** A run soon after the watch list changed, so a new card gets today's price. */
  soon(delayMs = 5_000): void {
    setTimeout(() => void this.tick(), delayMs).unref();
  }
}

/**
 * `GET /api/value-history/watch` and `POST /api/value-history/watch`, behind the
 * sync token. Under the `/api/value-history` prefix on purpose, so the split's
 * edge routing (roles.ts OWNER_PATH_PREFIXES) already sends it to the owner.
 */
export function priceWatchRouter(
  store: PriceWatchStore,
  opts: { auth: RequestHandler; limiter: RequestHandler; onChange?: () => void },
): Router {
  const router = Router();
  const PATH = "/api/value-history/watch";
  router.get(PATH, opts.limiter, opts.auth, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const body = store.body();
    if (!body) {
      res.status(503).json({ error: "store_unavailable" });
      return;
    }
    res.json(body);
  });
  router.post(PATH, opts.limiter, opts.auth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const ids = parseWatchedIds((req.body as { watched?: unknown } | undefined)?.watched);
    if (!ids) {
      res.status(400).json({ error: "invalid_watched", max: MAX_WATCHED });
      return;
    }
    const written = store.setWatched(ids);
    if (written !== "ok") {
      res.status(503).json({ error: written === "unavailable" ? "store_unavailable" : "write_failed" });
      return;
    }
    opts.onChange?.();
    res.json(store.body());
  });
  return router;
}
