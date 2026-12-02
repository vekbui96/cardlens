import { logUnavailable, readArrayStore, StoreUnavailableError, writeFileAtomic } from "./storeFile.ts";
import {
  binderStamp,
  mergeBinders,
  pruneBinderTombstones,
  referencedImageIds,
} from "../src/storage/binders.ts";
import type { Binder } from "../src/models/binderLayout.ts";

/**
 * Server-side binder store: the sync hub for hand-laid-out binders.
 *
 * Same shape and the same durability story as CollectionStore — a small JSON
 * file written temp → fsync → rename — and the same rule about the merge: it is
 * imported from the client's storage/binders.ts, never reimplemented here.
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
export class BinderStore {
  private binders: Binder[] = [];

  constructor(private readonly filePath: string) {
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
    const read = readArrayStore(this.filePath, parseBinder);
    if (read.kind === "ok") this.binders = read.rows;
    if (read.kind === "corrupt") {
      this.unavailable = read.reason;
      logUnavailable("binders", this.filePath, read.reason);
    }
  }

  /** Temp → fsync → rename (storeFile.ts). Never while unavailable. */
  private persist(): void {
    if (this.unavailable) throw new StoreUnavailableError("binders", this.unavailable);
    writeFileAtomic(this.filePath, JSON.stringify(this.binders));
  }

  all(): Binder[] {
    return this.binders;
  }

  /** Binders written after `ts` — tombstones included, or deletions never travel. */
  since(ts: number): Binder[] {
    return this.binders.filter((b) => binderStamp(b) > ts);
  }

  /** Merge incoming binders, persist, and return the full converged set. */
  merge(incoming: Binder[]): Binder[] {
    if (this.unavailable) throw new StoreUnavailableError("binders", this.unavailable);
    this.binders = pruneBinderTombstones(mergeBinders(this.binders, incoming));
    this.persist();
    return this.binders;
  }

  /** Image ids some live binder still points at. */
  referencedImages(): Set<string> {
    return referencedImageIds(this.binders);
  }
}
