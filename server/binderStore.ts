import { logUnavailable, StoreUnavailableError } from "./storeFile.ts";
import {
  jsonFileStorage,
  parseRows,
  type JsonCodec,
  type StoreStorage,
  type TableCodec,
} from "./storeStorage.ts";
import {
  binderStamp,
  isLiveBinder,
  mergeBinders,
  pruneBinderTombstones,
  referencedImageIds,
} from "../src/storage/binders.ts";
import type { Binder } from "../src/models/binderLayout.ts";

/**
 * Server-side binder store: the sync hub for hand-laid-out binders.
 *
 * Same shape and the same durability story as CollectionStore — a small JSON
 * file written temp → fsync → rename, or a SQLite table (server/stores.ts) —
 * and the same rule about the merge: it is imported from the client's
 * storage/binders.ts, never reimplemented here.
 *
 * The VALIDATION is imported for the same reason and now lives in
 * src/models/binderParse.ts, because the trade-share screen has to decide what
 * may be drawn from a link using exactly the rules this uses to decide what may
 * be stored. Re-exported below so this file stays the one import site for
 * callers and tests.
 *
 * Kept in its own file rather than folded into the collection, because the two
 * converge differently. The collection is an OR-Set of independent facts; a
 * binder is one artefact that last-write-wins. Sharing a file would invite
 * sharing a merge rule, which is the mistake.
 */
import { parseBinder } from "../src/models/binderParse.ts";

export { MAX_BINDERS_PER_REQUEST, parseBinder, parseSlot } from "../src/models/binderParse.ts";
/** binders.json, exactly as it has always been read and written. */
export const bindersJson: JsonCodec<Binder[]> = {
  parse: (raw) => parseRows(raw, parseBinder),
  serialize: (binders) => JSON.stringify(binders),
};

/** The `binders` table: one row per binder id, the binder itself as `doc`. */
export const bindersTable: TableCodec<Binder[]> = {
  table: "binders",
  columns: ["updated_at", "deleted_at", "stamp", "live"],
  rows: (binders) =>
    binders.map((b) => ({
      key: b.id,
      doc: b,
      columns: {
        updated_at: b.updatedAt,
        deleted_at: b.deletedAt ?? null,
        stamp: binderStamp(b),
        live: isLiveBinder(b) ? 1 : 0,
      },
    })),
  fromDocs: (docs) => parseRows(docs, parseBinder),
};

export class BinderStore {
  private binders: Binder[] = [];
  private readonly storage: StoreStorage<Binder[]>;

  /** A file path (the JSON store) or a storage (server/stores.ts). */
  constructor(source: string | StoreStorage<Binder[]>) {
    this.storage = typeof source === "string" ? jsonFileStorage(source, bindersJson) : source;
    this.load();
  }

  /**
   * Set when binders.json exists but cannot be understood (storeFile.ts). The
   * store then never writes and the routes answer 503. Starting empty would
   * overwrite the real file on the next merge, and the orphan sweep that runs
   * after a merge would delete every binder image older than a week.
   */
  get unavailableReason(): string | null {
    return this.unavailable;
  }
  private unavailable: string | null = null;

  private load(): void {
    this.binders = [];
    this.unavailable = null;
    const read = this.storage.load();
    if (read.kind === "ok") this.binders = read.value;
    if (read.kind === "corrupt") {
      this.unavailable = read.reason;
      logUnavailable("binders", this.storage.label, read.reason);
    }
  }

  /** Another process committed (SQLite only): read again before answering. */
  private fresh(): void {
    if (this.storage.changed()) this.load();
  }

  /** Temp → fsync → rename, or one SQLite transaction. Never while unavailable. */
  private persist(): void {
    if (this.unavailable) throw new StoreUnavailableError("binders", this.unavailable);
    this.storage.save(this.binders);
  }

  all(): Binder[] {
    this.fresh();
    return this.binders;
  }

  /** Binders written after `ts` — tombstones included, or deletions never travel. */
  since(ts: number): Binder[] {
    this.fresh();
    return this.binders.filter((b) => binderStamp(b) > ts);
  }

  /** Merge incoming binders, persist, and return the full converged set. */
  merge(incoming: Binder[], now = Date.now()): Binder[] {
    this.fresh();
    if (this.unavailable) throw new StoreUnavailableError("binders", this.unavailable);
    this.binders = pruneBinderTombstones(mergeBinders(this.binders, incoming), now);
    this.persist();
    return this.binders;
  }

  /** Image ids some live binder still points at. */
  referencedImages(): Set<string> {
    this.fresh();
    return referencedImageIds(this.binders);
  }
}
