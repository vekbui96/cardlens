import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

/**
 * Reading and writing the server's JSON stores.
 *
 * Writes go temp → fsync → rename: rename is atomic on NTFS, so a power cut
 * leaves the old file or the new one, never half of one.
 *
 * Reads tell "no file yet" apart from "a file we cannot understand". The second
 * used to start the store empty, and the next write then replaced the real file
 * with that empty state: shares.json and binders.json are not reproducible
 * (devices only re-push rows stamped after their watermark), and an empty binder
 * list also made the orphan sweep delete every uploaded binder image. A store
 * whose file is corrupt now refuses instead (`unavailable`), leaves the file
 * exactly as it found it, and fails /api/health until a human looks.
 */

export type StoreFileRead =
  { kind: "missing" } | { kind: "ok"; value: unknown } | { kind: "corrupt"; reason: string };

/** Read and parse a store file. Never throws; never modifies the file. */
export function readStoreFile(filePath: string): StoreFileRead {
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    // Locked, permission denied, a directory: unknown contents, so not "empty".
    return { kind: "corrupt", reason: `unreadable (${(err as NodeJS.ErrnoException).code ?? String(err)})` };
  }
  // A zero-byte file is what a non-atomic write interrupted by a power cut leaves.
  if (text.trim() === "") return { kind: "corrupt", reason: "empty file" };
  try {
    return { kind: "ok", value: JSON.parse(text) as unknown };
  } catch (err) {
    return { kind: "corrupt", reason: `invalid JSON (${(err as Error).message})` };
  }
}

/**
 * Parse an array store (collection, binders, shares): each row through `parse`,
 * invalid rows dropped alone. Corrupt when the file is not JSON, not an array,
 * or a non-empty array in which not a single row is valid (a wholesale shape
 * change, not one bad row).
 */
export function readArrayStore<T>(
  filePath: string,
  parse: (row: unknown) => T | null,
): { kind: "missing" } | { kind: "ok"; rows: T[] } | { kind: "corrupt"; reason: string } {
  const read = readStoreFile(filePath);
  if (read.kind !== "ok") return read;
  if (!Array.isArray(read.value)) return { kind: "corrupt", reason: "not an array" };
  const rows = read.value.flatMap((r) => parse(r) ?? []);
  if (read.value.length > 0 && rows.length === 0) {
    return { kind: "corrupt", reason: `none of ${read.value.length} rows is valid` };
  }
  return { kind: "ok", rows };
}

/**
 * The temp file for a CACHE write. Per process, because the public/owner split (server/roles.ts)
 * can put two processes on one cache folder: with a shared `<file>.tmp`, one process could
 * rename the other's half-written temp into place. The irreplaceable JSON stores keep
 * `<file>.tmp`: only one process ever writes them (the split needs SQLite).
 */
export function cacheTempPath(filePath: string): string {
  return `${filePath}.${process.pid}.tmp`;
}

/** Temp → fsync → rename. Throws on failure; the target is then untouched. */
export function writeFileAtomic(filePath: string, text: string, tmp = `${filePath}.tmp`): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, filePath);
}

/** Thrown by a store asked to write while its file could not be read. */
export class StoreUnavailableError extends Error {
  constructor(
    readonly store: string,
    readonly reason: string,
  ) {
    super(`${store} store is unavailable: ${reason}`);
    this.name = "StoreUnavailableError";
  }
}

/** The loud boot message for a refused store. */
export function logUnavailable(store: string, filePath: string, reason: string): void {
  console.error(
    `[cardlens] !!! ${store} store REFUSED: ${filePath} is ${reason}. ` +
      `The file is left untouched; ${store} reads and writes answer 503 and /api/health fails ` +
      `until it is repaired or restored from D:\\services\\backups and the service restarted.`,
  );
}
