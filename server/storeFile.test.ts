import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cacheTempPath, readArrayStore, readStoreFile, writeFileAtomic } from "./storeFile.ts";

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-storefile-"));
  file = join(dir, "store.json");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("readStoreFile", () => {
  it("tells a missing file apart from a corrupt one", () => {
    expect(readStoreFile(file)).toEqual({ kind: "missing" });
    writeFileSync(file, '{"a":1}');
    expect(readStoreFile(file)).toEqual({ kind: "ok", value: { a: 1 } });
    writeFileSync(file, '{"a":');
    expect(readStoreFile(file).kind).toBe("corrupt");
    writeFileSync(file, "  \n");
    expect(readStoreFile(file)).toEqual({ kind: "corrupt", reason: "empty file" });
  });

  it("treats a path it cannot read as corrupt, not as empty", () => {
    mkdirSync(file);
    expect(readStoreFile(file).kind).toBe("corrupt");
  });
});

describe("readArrayStore", () => {
  const parse = (r: unknown) => (typeof r === "number" ? r : null);

  it("drops bad rows alone, but refuses a file with no valid row", () => {
    writeFileSync(file, '[1, "x", 3]');
    expect(readArrayStore(file, parse)).toEqual({ kind: "ok", rows: [1, 3] });
    writeFileSync(file, "[]");
    expect(readArrayStore(file, parse)).toEqual({ kind: "ok", rows: [] });
    writeFileSync(file, '["x", "y"]');
    expect(readArrayStore(file, parse)).toEqual({ kind: "corrupt", reason: "none of 2 rows is valid" });
    writeFileSync(file, '{"rows":[1]}');
    expect(readArrayStore(file, parse)).toEqual({ kind: "corrupt", reason: "not an array" });
  });
});

describe("writeFileAtomic", () => {
  it("replaces the file and leaves no temp file", () => {
    writeFileSync(file, "old");
    writeFileAtomic(file, "new");
    expect(readFileSync(file, "utf8")).toBe("new");
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it("creates the directory", () => {
    const nested = join(dir, "a", "b", "store.json");
    writeFileAtomic(nested, "[]");
    expect(readFileSync(nested, "utf8")).toBe("[]");
  });

  it("leaves the target untouched when the write fails", () => {
    writeFileSync(file, "old");
    mkdirSync(`${file}.tmp`); // the temp path cannot be opened as a file
    expect(() => writeFileAtomic(file, "new")).toThrow();
    expect(readFileSync(file, "utf8")).toBe("old");
  });
});

describe("cacheTempPath", () => {
  it("is per process, so two processes sharing a cache folder never rename each other's temp", () => {
    expect(cacheTempPath(join("c", "sv1.json"))).toBe(`${join("c", "sv1.json")}.${process.pid}.tmp`);
  });

  it("is what a cache write goes through, leaving no temp behind", () => {
    const file = join(dir, "cache", "sv1.json");
    writeFileAtomic(file, "{}", cacheTempPath(file));
    expect(readFileSync(file, "utf8")).toBe("{}");
    expect(existsSync(cacheTempPath(file))).toBe(false);
  });
});
