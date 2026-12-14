import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BinderImageStore } from "./binderImages.ts";
import { BinderStore } from "./binderStore.ts";
import { CardIndexLookup } from "./cardIndexLookup.ts";
import { CollectionStore } from "./collectionStore.ts";
import { type AppOptions, createApp } from "./index.ts";
import { MaultClient } from "./mault.ts";
import { MetricsStore } from "./metricsStore.ts";
import { PriceWatchStore } from "./priceWatch.ts";
import { PrintingsStore } from "./printingsStore.ts";
import { checkRoleBackend, edgeTarget, roleMounts, serverRole, type ServerRole } from "./roles.ts";
import { SealedStore } from "./sealedStore.ts";
import { trustProxy } from "./security.ts";
import { SessionStore } from "./sessionStore.ts";
import { ShareStore } from "./shareStore.ts";
import { ValueHistoryStore } from "./valueHistory.ts";

// Route mounting per role (server/roles.ts). The two-process, shared-database half is
// server/split.process.test.ts.

const TOKEN = "owner-test-token";
const TARGET = "target-test-token";

describe("CARDLENS_ROLE", () => {
  it("defaults to all and accepts the three roles in any case", () => {
    expect(serverRole(undefined)).toBe("all");
    expect(serverRole("")).toBe("all");
    expect(serverRole(" All ")).toBe("all");
    expect(serverRole("PUBLIC")).toBe("public");
    expect(serverRole("owner")).toBe("owner");
  });

  it("throws on anything else rather than picking a role", () => {
    expect(() => serverRole("both")).toThrow(/CARDLENS_ROLE/);
    expect(() => serverRole("private")).toThrow(/CARDLENS_ROLE/);
  });

  it("needs the sqlite backend to split", () => {
    expect(() => checkRoleBackend("all", "json")).not.toThrow();
    expect(() => checkRoleBackend("all", "sqlite")).not.toThrow();
    expect(() => checkRoleBackend("public", "sqlite")).not.toThrow();
    expect(() => checkRoleBackend("owner", "sqlite")).not.toThrow();
    expect(() => checkRoleBackend("public", "json")).toThrow(/CARDLENS_STORE=sqlite/);
    expect(() => checkRoleBackend("owner", "json")).toThrow(/CARDLENS_STORE=sqlite/);
  });

  it("mounts every group in all", () => {
    expect(roleMounts("all")).toEqual({ publicOnly: true, publicReads: true, owner: true });
    expect(roleMounts("public")).toEqual({ publicOnly: true, publicReads: true, owner: false });
    expect(roleMounts("owner")).toEqual({ publicOnly: false, publicReads: true, owner: true });
  });
});

describe("TRUSTED_PROXIES", () => {
  it("is loopback unless set, and never trusts everyone", () => {
    expect(trustProxy({})).toBe("loopback");
    expect(trustProxy({ TRUSTED_PROXIES: " " })).toBe("loopback");
    expect(trustProxy({ TRUSTED_PROXIES: "loopback, 172.30.0.10" })).toBe("loopback,172.30.0.10");
    expect(() => trustProxy({ TRUSTED_PROXIES: "true" })).toThrow(/TRUSTED_PROXIES/);
    expect(() => trustProxy({ TRUSTED_PROXIES: "loopback,*" })).toThrow(/TRUSTED_PROXIES/);
  });

  // In the docker-host VM the container sees Funnel's and Caddy's requests from the host
  // portproxy (192.168.250.1), not loopback: the app itself must apply the list, not only parse it.
  type TrustFn = (addr: string, hop: number) => boolean;
  const trustFn = (app: ReturnType<typeof createApp>) => app.get("trust proxy fn") as TrustFn;

  it("is applied by createApp: loopback by default, the listed proxies when set", () => {
    const plain = trustFn(build("owner"));
    expect(plain("127.0.0.1", 0)).toBe(true);
    expect(plain("192.168.250.1", 0)).toBe(false);
    const listed = trustFn(build("owner", { trustProxy: "loopback,192.168.250.1" }));
    expect(listed("192.168.250.1", 0)).toBe(true);
    expect(listed("172.30.0.5", 0)).toBe(false);
  });

  it("comes from the TRUSTED_PROXIES environment variable when the server starts", async () => {
    vi.stubEnv("TRUSTED_PROXIES", "loopback,192.168.250.1");
    vi.resetModules();
    try {
      const fresh = (await import("./index.ts")) as typeof import("./index.ts");
      const app = build("public", {}, fresh.createApp);
      expect(trustFn(app)("192.168.250.1", 0)).toBe(true);
      expect(trustFn(app)("10.0.0.7", 0)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

/**
 * Every route, in the order `all` registers it: the server as it was before the split. If this
 * list changes, a route was added, removed or reordered, and the split table below must say
 * which process serves it.
 */
type Group = "public" | "read" | "owner" | "both";
const ROUTES: [method: string, path: string, group: Group][] = [
  ["get", "/api/health", "both"],
  ["post", "/api/session", "public"],
  ["get", "/api/session/:code", "public"],
  ["post", "/api/session/:code/submit", "public"],
  ["get", "/api/collection", "owner"],
  ["get", "/api/value-history", "owner"],
  ["get", "/api/value-history/watch", "owner"],
  ["post", "/api/value-history/watch", "owner"],
  ["post", "/api/collection/merge", "owner"],
  ["post", "/api/metrics", "owner"],
  ["get", "/api/metrics/summary", "read"],
  ["get", "/api/binders", "owner"],
  ["post", "/api/binders/merge", "owner"],
  ["post", "/api/binders/images", "owner"],
  ["get", "/api/binders/images/:id", "read"],
  ["get", "/api/recognize/bench", "owner"],
  ["get", "/api/recognize/health", "owner"],
  ["post", "/api/recognize", "owner"],
  ["post", "/api/cards/identify", "owner"],
  ["get", "/api/target/state", "owner"],
  ["post", "/api/target/watchlist", "owner"],
  ["patch", "/api/target/watchlist/:tcin", "owner"],
  ["delete", "/api/target/watchlist/:tcin", "owner"],
  ["post", "/api/target/watchlist/:tcin/check", "owner"],
  ["post", "/api/target/watchlist/:tcin/testcart", "owner"],
  ["post", "/api/target/pause", "owner"],
  ["post", "/api/share", "owner"],
  ["get", "/api/share", "owner"],
  ["post", "/api/share/binder", "owner"],
  ["delete", "/api/share/:id", "owner"],
  ["get", "/api/share/:id", "read"],
  ["get", "/api/printings/:setId", "public"],
  ["get", "/api/sealed/:setId", "public"],
  ["get", "/api/set-information/:setId", "public"],
  ["get", "/api/catalog/prices", "public"],
  ["get", "/api/catalog/names", "public"],
  ["get", "/api/catalog/sets", "public"],
  ["get", "/api/catalog/cards", "public"],
  ["get", "/api/catalog/cards/:id", "public"],
];

function expected(role: ServerRole): string[] {
  return ROUTES.filter(([, , g]) => {
    if (role === "all" || g === "both" || g === "read") return true;
    return role === "public" ? g === "public" : g === "owner";
  }).map(([m, p]) => `${m} ${p}`);
}

let dir: string;
let server: Server | null = null;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-roles-"));
});

afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  server = null;
  rmSync(dir, { recursive: true, force: true });
});

function build(role: ServerRole, extra: AppOptions = {}, make: typeof createApp = createApp) {
  return make(
    new SessionStore(60_000),
    new CollectionStore(join(dir, "collection.json")),
    new PrintingsStore(join(dir, "printings")),
    new SealedStore(join(dir, "sealed")),
    new ShareStore(join(dir, "shares.json")),
    new BinderStore(join(dir, "binders.json")),
    new BinderImageStore(join(dir, "binder-images")),
    new MetricsStore(join(dir, "metrics.json")),
    new MaultClient(new CardIndexLookup(join(dir, "card-index")), {
      url: "",
      email: "",
      password: "",
      orgId: "",
      collectionGuid: "",
    }),
    new ValueHistoryStore(join(dir, "value-history.json")),
    {
      role,
      collectionToken: TOKEN,
      targetToken: TARGET,
      priceWatch: new PriceWatchStore(join(dir, "price-watch.json")),
      ...extra,
    },
  );
}

async function start(role: ServerRole): Promise<string> {
  const app = build(role);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
  handle?: { stack?: Layer[] };
}

/** The routes an Express app actually answers, in registration order, nested routers included. */
function mountedRoutes(app: unknown): string[] {
  const out: string[] = [];
  const walk = (stack: Layer[]) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const m of Object.keys(layer.route.methods)) out.push(`${m} ${layer.route.path}`);
      } else if (layer.handle?.stack) {
        walk(layer.handle.stack);
      }
    }
  };
  const router = Reflect.get(app as object, "_router") as { stack: Layer[] } | undefined;
  walk(router?.stack ?? []);
  return out;
}

describe("route mounting per role", () => {
  it("all mounts every route in today's order", () => {
    expect(mountedRoutes(build("all"))).toEqual(expected("all"));
  });

  it.each(["public", "owner"] as const)("%s mounts exactly its routes", (role) => {
    expect(mountedRoutes(build(role))).toEqual(expected(role));
  });

  it("an edge routing by path prefix sends each route to a process that serves it", () => {
    const pub = new Set(expected("public"));
    const own = new Set(expected("owner"));
    for (const [m, p] of ROUTES) {
      const key = `${m} ${p}`;
      const target = edgeTarget(p.replace(/:[a-z]+/gi, "x"));
      expect(target === "owner" ? own.has(key) : pub.has(key), `${key} -> ${target}`).toBe(true);
    }
    expect(edgeTarget("/api/bindersx")).toBe("public");
    expect(edgeTarget("/api/catalog/cards/sv1-1")).toBe("public");
    expect(edgeTarget("/api/cards/identify")).toBe("owner");
    // Price watch rides the value-history prefix: no roles.ts or Funnel change (#433).
    expect(edgeTarget("/api/value-history/watch")).toBe("owner");
  });
});

/** One concrete request per owner route, with both tokens presented. */
const OWNER_REQUESTS: [method: string, path: string, body?: unknown][] = [
  ["GET", "/api/collection"],
  ["POST", "/api/collection/merge", { rows: [] }],
  ["GET", "/api/value-history"],
  ["GET", "/api/value-history/watch"],
  ["POST", "/api/value-history/watch", { watched: ["sv1-1"] }],
  ["POST", "/api/metrics", { days: {} }],
  ["GET", "/api/binders"],
  ["POST", "/api/binders/merge", { binders: [] }],
  ["POST", "/api/binders/images", { dataUrl: "data:image/png;base64,AAAA" }],
  ["GET", "/api/recognize/bench"],
  ["GET", "/api/recognize/health"],
  ["POST", "/api/recognize"],
  ["POST", "/api/cards/identify"],
  ["GET", "/api/target/state"],
  ["POST", "/api/target/watchlist", { target: "x" }],
  ["PATCH", "/api/target/watchlist/12345678", { enabled: true }],
  ["DELETE", "/api/target/watchlist/12345678"],
  ["POST", "/api/target/watchlist/12345678/check"],
  ["POST", "/api/target/watchlist/12345678/testcart"],
  ["POST", "/api/target/pause", { paused: true }],
  ["POST", "/api/share", { setId: "sv1", setName: "Scarlet & Violet" }],
  ["GET", "/api/share"],
  ["POST", "/api/share/binder", { binderId: "b1" }],
  ["DELETE", "/api/share/0123456789abcdef0123456789abcdef"],
];

function send(base: string, method: string, path: string, body?: unknown, token = TOKEN) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("the public role cannot reach an owner route, token or not", () => {
  it.each(OWNER_REQUESTS)("%s %s is a 404 with the collection token", async (method, path, body) => {
    const base = await start("public");
    const res = await send(base, method, path, body);
    expect(res.status).toBe(404);
  });

  it.each(OWNER_REQUESTS.filter(([, p]) => p.startsWith("/api/target")))(
    "%s %s is a 404 with the Target token",
    async (method, path, body) => {
      const base = await start("public");
      expect((await send(base, method, path, body, TARGET)).status).toBe(404);
    },
  );

  it("still serves the public routes, the share page and health (with its role)", async () => {
    const base = await start("public");
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, sessions: 0, role: "public" });

    const session = await fetch(`${base}/api/session`, { method: "POST" });
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ code: expect.any(String) });

    expect((await fetch(`${base}/api/share/0123456789abcdef0123456789abcdef`)).status).toBe(404);
    expect((await fetch(`${base}/api/binders/images/nope`)).status).toBe(404);
    expect((await fetch(`${base}/api/metrics/summary`)).status).toBe(200);
    // Mounted (a 400 from the handler, not the app's 404), without touching an upstream.
    expect((await fetch(`${base}/api/printings/sv1`)).status).toBe(400);
    expect((await fetch(`${base}/api/sealed/sv1`)).status).toBe(400);
    expect((await fetch(`${base}/api/catalog/prices`)).status).toBe(400);
    expect((await fetch(`${base}/api/catalog/names`)).status).toBe(400);
  });
});

describe("the owner role", () => {
  it("serves the owner routes behind the token", async () => {
    const base = await start("owner");
    const health = await fetch(`${base}/api/health`);
    expect(await health.json()).toEqual({ ok: true, sessions: 0, role: "owner" });

    expect((await send(base, "GET", "/api/collection", undefined, "wrong")).status).toBe(401);
    const merged = await send(base, "POST", "/api/collection/merge", {
      rows: [{ cardId: "sv1-1", setId: "sv1", finish: "normal", at: Date.now() }],
    });
    expect(merged.status).toBe(200);
    const share = await send(base, "POST", "/api/share", { setId: "sv1", setName: "Scarlet & Violet" });
    const { id } = (await share.json()) as { id: string };
    const page = await fetch(`${base}/api/share/${id}`);
    expect(page.status).toBe(200);
    expect(await page.json()).toMatchObject({ kind: "set", owned: [{ collectorNumber: "1" }] });
    expect((await send(base, "GET", "/api/target/state", undefined, "wrong")).status).toBe(401);
  });

  it("does not serve the companion relay or the catalog", async () => {
    const base = await start("owner");
    expect((await fetch(`${base}/api/session`, { method: "POST" })).status).toBe(404);
    expect((await fetch(`${base}/api/session/ABCD`)).status).toBe(404);
    expect((await fetch(`${base}/api/printings/sv1?name=x`)).status).toBe(404);
    expect((await fetch(`${base}/api/catalog/prices?sets=sv1`)).status).toBe(404);
    expect((await fetch(`${base}/api/catalog/cards/sv1-1`)).status).toBe(404);
  });
});

describe("price watch routes (#433)", () => {
  it.each(["owner", "all"] as const)("%s: reads and writes with the token, 401 without", async (role) => {
    const base = await start(role);
    expect((await fetch(`${base}/api/value-history/watch`)).status).toBe(401);
    expect((await send(base, "GET", "/api/value-history/watch", undefined, "wrong")).status).toBe(401);
    expect(
      (await send(base, "POST", "/api/value-history/watch", { watched: ["sv1-1"] }, "wrong")).status,
    ).toBe(401);

    const empty = await send(base, "GET", "/api/value-history/watch");
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ version: 1, currency: "USD", watched: [], cards: {} });

    const put = await send(base, "POST", "/api/value-history/watch", {
      watched: ["sv1-1", "sv1-2", "sv1-1"],
    });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ watched: ["sv1-1", "sv1-2"] });
    const read = await send(base, "GET", "/api/value-history/watch");
    expect(await read.json()).toMatchObject({ watched: ["sv1-1", "sv1-2"] });
  });

  it("refuses a bad list or one over the cap", async () => {
    const base = await start("owner");
    for (const body of [
      {},
      { watched: "sv1-1" },
      { watched: ["not a card"] },
      { watched: Array.from({ length: 51 }, (_, i) => `sv1-${i}`) },
    ]) {
      expect((await send(base, "POST", "/api/value-history/watch", body)).status).toBe(400);
    }
  });
});

describe("all (the default) is unchanged", () => {
  it("answers health without a role field", async () => {
    const base = await start("all");
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ ok: true, sessions: 0 });
  });

  it("serves owner and public routes from one process", async () => {
    const base = await start("all");
    expect((await send(base, "GET", "/api/collection")).status).toBe(200);
    expect((await fetch(`${base}/api/session`, { method: "POST" })).status).toBe(200);
  });
});
