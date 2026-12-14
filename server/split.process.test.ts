import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openStoreDb } from "./sqlite.ts";

/**
 * The split for real: two server processes (`CARDLENS_ROLE=owner` and `=public`), started the
 * way the service starts (`tsx server/index.ts`), on one SQLite file. Proves that what the owner
 * commits, the public process serves on its next request (SQLite `data_version`), that the public
 * process cannot reach an owner route, and that the two run side by side under load without
 * SQLITE_BUSY. Route-by-route mounting is server/roles.test.ts.
 */

const TOKEN = "split-test-token";
let dir: string;
const children: ChildProcess[] = [];
const logs = new Map<string, string>();
let owner = "";
let pub = "";

function boot(role: "owner" | "public"): Promise<string> {
  // The test runner's own markers must not leak in: VITEST makes index.ts skip listen().
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env))
    if (!k.startsWith("VITEST") && v !== undefined) env[k] = v;
  Object.assign(env, {
    NODE_ENV: "test",
    CARDLENS_ROLE: role,
    CARDLENS_STORE: "sqlite",
    CARDLENS_DB: join(dir, "cardlens.db"),
    COLLECTION_FILE: join(dir, "collection.json"),
    BINDERS_FILE: join(dir, "binders.json"),
    SHARES_FILE: join(dir, "shares.json"),
    BINDER_IMAGES_DIR: join(dir, "binder-images"),
    PRINTINGS_DIR: join(dir, "cache", "printings"),
    SEALED_DIR: join(dir, "cache", "sealed"),
    CATALOG_PRICES_DIR: join(dir, "cache", "catalog-prices"),
    COLLECTION_TOKEN: TOKEN,
    VALUE_HISTORY_JOB: "off",
    HOST: "127.0.0.1",
    PORT: "0",
  });
  const child = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  logs.set(role, "");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${role} did not start:\n${logs.get(role)}`)), 45_000);
    const onData = (chunk: Buffer) => {
      const text = logs.get(role) + chunk.toString();
      logs.set(role, text);
      const m = /on (http:\/\/127\.0\.0\.1:\d+)/.exec(text);
      if (m) {
        clearTimeout(timer);
        resolve(m[1] as string);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code) => reject(new Error(`${role} exited ${code}:\n${logs.get(role)}`)));
  });
}

function call(base: string, method: string, path: string, body?: unknown, token: string | null = TOKEN) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function json<T>(res: Response | Promise<Response>): Promise<T> {
  const r = await res;
  expect(r.status, `${r.url} answered ${r.status}`).toBe(200);
  return (await r.json()) as T;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-split-"));
  // The database exists before either process starts, as after the cutover (only the import
  // tool creates one; a missing database refuses the stores).
  const db = openStoreDb(join(dir, "cardlens.db"), { create: true });
  if (!db.ok) throw new Error(db.reason);
  db.db.close();
  [owner, pub] = await Promise.all([boot("owner"), boot("public")]);
}, 60_000);

afterAll(() => {
  for (const c of children) c.kill();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows may still hold the database for a moment after the kill; the OS temp dir is fine
  }
});

describe("two processes on one database", () => {
  it("both are healthy and say which role they are; the public store is read-only", async () => {
    expect(await json(fetch(`${owner}/api/health`))).toEqual({ ok: true, sessions: 0, role: "owner" });
    expect(await json(fetch(`${pub}/api/health`))).toEqual({ ok: true, sessions: 0, role: "public" });
    expect(logs.get("public")).toContain("(read-only)");
    expect(logs.get("owner")).not.toContain("(read-only)");
  });

  it("the public process refuses owner routes with a valid token (404, not mounted)", async () => {
    for (const [method, path, body] of [
      ["GET", "/api/collection", undefined],
      ["POST", "/api/collection/merge", { rows: [] }],
      ["GET", "/api/binders", undefined],
      ["POST", "/api/binders/merge", { binders: [] }],
      ["POST", "/api/metrics", { days: {} }],
      ["POST", "/api/share", { setId: "sv1", setName: "S" }],
      ["GET", "/api/share", undefined],
      ["GET", "/api/value-history", undefined],
      ["GET", "/api/value-history/watch", undefined],
      ["POST", "/api/value-history/watch", { watched: ["sv1-1"] }],
    ] as const) {
      expect((await call(pub, method, path, body)).status, `${method} ${path}`).toBe(404);
    }
  });

  it("the owner process keeps the price watch list in its own file beside the data (#433)", async () => {
    const written = await json<{ watched: string[] }>(
      call(owner, "POST", "/api/value-history/watch", { watched: ["sv1-1"] }),
    );
    expect(written.watched).toEqual(["sv1-1"]);
    const read = await json<{ watched: string[] }>(call(owner, "GET", "/api/value-history/watch"));
    expect(read.watched).toEqual(["sv1-1"]);
    expect(existsSync(join(dir, "price-watch.json"))).toBe(true);
  });

  it("the owner process does not run the companion relay (its sessions live in one process)", async () => {
    expect((await call(owner, "POST", "/api/session", undefined, null)).status).toBe(404);
    expect((await call(pub, "POST", "/api/session", undefined, null)).status).toBe(200);
  });

  it("a set share made on the owner is served by the public process, with rows merged later", async () => {
    const at = Date.now();
    await json(
      call(owner, "POST", "/api/collection/merge", {
        rows: [{ cardId: "sv1-1", setId: "sv1", finish: "normal", at }],
      }),
    );
    const share = await json<{ id: string }>(
      call(owner, "POST", "/api/share", { setId: "sv1", setName: "Scarlet & Violet" }),
    );
    const first = await json<{ owned: unknown[] }>(fetch(`${pub}/api/share/${share.id}`));
    expect(first.owned).toEqual([{ collectorNumber: "1", finish: "normal", at }]);

    // Written after the public process last read: it must reload, not serve its old copy.
    await json(
      call(owner, "POST", "/api/collection/merge", {
        rows: [{ cardId: "sv1-2", setId: "sv1", finish: "reverse", at: at + 1 }],
      }),
    );
    const second = await json<{ owned: { collectorNumber: string }[] }>(
      fetch(`${pub}/api/share/${share.id}`),
    );
    expect(second.owned.map((r) => r.collectorNumber)).toEqual(["1", "2"]);

    // Revoked on the owner: the public link dies on the next request.
    await json(call(owner, "DELETE", `/api/share/${share.id}`));
    expect((await fetch(`${pub}/api/share/${share.id}`)).status).toBe(404);
  });

  it("a binder trade link made on the owner is served by the public process", async () => {
    const now = Date.now();
    await json(
      call(owner, "POST", "/api/binders/merge", {
        binders: [
          { id: "b1", name: "Trades", format: "9", pages: [{ slots: {} }], createdAt: now, updatedAt: now },
        ],
      }),
    );
    const share = await json<{ id: string }>(call(owner, "POST", "/api/share/binder", { binderId: "b1" }));
    const page = await json<{ kind: string; binder: { name: string } }>(
      fetch(`${pub}/api/share/${share.id}`),
    );
    expect(page).toMatchObject({ kind: "binder", binder: { name: "Trades" } });
  });

  it("metrics written on the owner show in the public summary", async () => {
    const day = new Date().toISOString().slice(0, 10);
    await json(call(owner, "POST", "/api/metrics", { days: { [day]: { "sync.ok": 3 } } }));
    const summary = await json<{ totals: Record<string, number> }>(
      fetch(`${pub}/api/metrics/summary?days=1`),
    );
    expect(summary.totals["sync.ok"]).toBe(3);
  });

  it("runs side by side under load: owner writes and public reads interleaved, no errors", async () => {
    const share = await json<{ id: string }>(
      call(owner, "POST", "/api/share", { setId: "load", setName: "Load test" }),
    );
    const base = Date.now();
    const writes = Array.from({ length: 40 }, (_, i) =>
      call(owner, "POST", "/api/collection/merge", {
        rows: [{ cardId: `load-${i + 1}`, setId: "load", finish: "normal", at: base + i }],
      }).then((r) => r.status),
    );
    const reads = Array.from({ length: 80 }, () =>
      fetch(`${pub}/api/share/${share.id}`).then((r) => r.status),
    );
    const statuses = await Promise.all([...writes, ...reads]);
    expect(statuses.every((s) => s === 200)).toBe(true);
    const final = await json<{ owned: unknown[] }>(fetch(`${pub}/api/share/${share.id}`));
    expect(final.owned).toHaveLength(40);
    const all = await json<{ rows: unknown[] }>(call(owner, "GET", "/api/collection"));
    expect(all.rows.length).toBe(42);
    expect(`${logs.get("owner")}${logs.get("public")}`).not.toMatch(/SQLITE_BUSY|database is locked/i);
  });
});
