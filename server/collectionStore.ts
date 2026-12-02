import { logUnavailable, readArrayStore, StoreUnavailableError, writeFileAtomic } from "./storeFile.ts";
import { canonicalFinish } from "../src/models/finishes.ts";
import {
  mergePrintings,
  optionalRowFields,
  pruneTombstones,
  rowStamp,
  type OwnedPrinting,
} from "../src/storage/printings.ts";

/**
 * Server-side collection store: the sync hub between devices.
 *
 * Deliberately NOT a database. The whole dataset is a few thousand tiny rows
 * read and written wholesale, and the only durability requirement is surviving
 * a power cut mid-write — which write-temp → fsync → rename already gives on
 * NTFS. A native SQLite module would add a Windows build toolchain to a
 * headless box for no benefit at this size.
 *
 * The merge rule is imported from the client's printings.ts rather than
 * reimplemented: two copies of a convergence rule that drift is exactly how a
 * sync system starts losing data.
 */

/** Rejects absurd payloads on a publicly reachable endpoint. */
export const MAX_ROWS_PER_REQUEST = 50_000;

/**
 * Finishes are `type` or `type:foil` keys and CANNOT be an allow-list: sets
 * keep inventing foils (pokeball, masterball, tinsel, cosmos, energy,
 * friendball, loveball, quickball, team-rocket across three 2025-26 sets
 * alone), and a finish the client can mark but the server rejects is silently
 * dropped on sync — data loss that looks like nothing happened.
 *
 * So validate the SHAPE and bound the length instead.
 */
const FINISH_PATTERN = /^[A-Za-z][A-Za-z0-9-]{0,29}(:[A-Za-z0-9-]{1,29})?$/;

/**
 * Validate an untrusted row. The endpoint is on the public internet, so a
 * malformed or hostile row must be dropped rather than persisted — one bad
 * `at` of Infinity would win every future merge for that card, permanently.
 */
export function parseRow(value: unknown): OwnedPrinting | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;

  if (typeof v.cardId !== "string" || !v.cardId || v.cardId.length > 100) return null;
  if (typeof v.setId !== "string" || !v.setId || v.setId.length > 100) return null;
  if (typeof v.finish !== "string" || !FINISH_PATTERN.test(v.finish)) return null;
  if (typeof v.at !== "number" || !Number.isFinite(v.at) || v.at < 0) return null;
  if (v.deletedAt !== undefined) {
    if (typeof v.deletedAt !== "number" || !Number.isFinite(v.deletedAt) || v.deletedAt < 0) return null;
  }
  return {
    cardId: v.cardId,
    setId: v.setId,
    // Every optional field, from the list SHARED with the device's own parser
    // (`toPrintings` in src/storage/repositories.ts). parseRow is a whitelist,
    // so a field it does not name is silently dropped — which is how a client
    // that knew about a second game would have its rows handed back belonging
    // to the first one, and how a collector number written on the device would
    // vanish on its first sync. Naming the fields in one place is what stops
    // the two ends drifting; a field that fails to parse is dropped ALONE, so
    // the row still stores.
    ...optionalRowFields(v),
    // Canonicalised on ingest, matching the client. Without this the store
    // accumulates "holofoil" AND "holo" as separate OR-Set keys for one
    // printing, inflating every count on the server side. Applies to rows read
    // from disk too, so existing legacy rows migrate on load.
    finish: canonicalFinish(v.finish),
    at: v.at,
    ...(typeof v.deletedAt === "number" ? { deletedAt: v.deletedAt } : {}),
  };
}

export class CollectionStore {
  private rows: OwnedPrinting[] = [];

  constructor(private readonly filePath: string) {
    this.load();
  }

  /**
   * Set when collection.json exists but cannot be understood. The store then
   * holds nothing, never writes, and the routes answer 503: starting empty and
   * persisting would replace the real file, and devices only re-push rows
   * stamped after their watermark, so those rows would never come back.
   */
  get unavailableReason(): string | null {
    return this.unavailable;
  }
  private unavailable: string | null = null;

  private load(): void {
    const read = readArrayStore(this.filePath, parseRow);
    if (read.kind === "ok") this.rows = read.rows;
    if (read.kind === "corrupt") {
      this.unavailable = read.reason;
      logUnavailable("collection", this.filePath, read.reason);
    }
  }

  /** Temp → fsync → rename (storeFile.ts). Never while unavailable. */
  private persist(): void {
    if (this.unavailableReason) throw new StoreUnavailableError("collection", this.unavailableReason);
    writeFileAtomic(this.filePath, JSON.stringify(this.rows));
  }

  all(): OwnedPrinting[] {
    return this.rows;
  }

  /**
   * Rows written after `ts`. Comparison is inclusive-exclusive by watermark, so
   * a client that stores the returned `at` and sends it back next time sees
   * every change exactly once.
   */
  since(ts: number): OwnedPrinting[] {
    return this.rows.filter((r) => rowStamp(r) > ts);
  }

  /** Merge incoming rows, persist, and return the full converged set. */
  merge(incoming: OwnedPrinting[]): OwnedPrinting[] {
    if (this.unavailableReason) throw new StoreUnavailableError("collection", this.unavailableReason);
    this.rows = pruneTombstones(mergePrintings(this.rows, incoming));
    this.persist();
    return this.rows;
  }
}
