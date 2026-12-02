import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BinderImageStore } from "./binderImages.ts";
import { BinderStore } from "./binderStore.ts";
import { CardIndexLookup } from "./cardIndexLookup.ts";
import { CollectionStore } from "./collectionStore.ts";
import { createApp } from "./index.ts";
import { MaultClient } from "./mault.ts";
import { MetricsStore } from "./metricsStore.ts";
import { PrintingsStore } from "./printingsStore.ts";
import { SealedStore } from "./sealedStore.ts";
import { SessionStore } from "./sessionStore.ts";
import { ShareStore } from "./shareStore.ts";
import { ValueHistoryStore } from "./valueHistory.ts";

// The whole app on a scratch data dir: every store is passed in, so nothing
// reads or writes D:/services/data. ALLOWED_ORIGINS and COLLECTION_TOKEN are
// unset under Vitest, so CORS is the dev default (Pages + localhost) and the
// token routes answer 503 before any token check.

let dir: string;
let server: Server | null = null;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cardlens-app-"));
});

afterEach(async () => {
  if (server) await new Promise((r) => server!.close(r));
  server = null;
  rmSync(dir, { recursive: true, force: true });
});

async function start(): Promise<string> {
  const app = createApp(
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
  );
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("health and the irreplaceable stores", () => {
  it("is healthy on a fresh data dir", async () => {
    const base = await start();
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  it.each(["collection", "binders", "shares"])(
    "fails health when %s.json is corrupt at boot, refuses its routes, and leaves the file untouched",
    async (name) => {
      const file = join(dir, `${name}.json`);
      writeFileSync(file, "[{ truncated");
      const base = await start();

      const health = await fetch(`${base}/api/health`);
      expect(health.status).toBe(503);
      expect(await health.json()).toMatchObject({ ok: false, unavailable: [name] });

      // The public share read depends on all three; it must not answer from an empty store.
      const share = await fetch(`${base}/api/share/abcdefghijklmnop`);
      expect(share.status).toBe(503);
      expect(await share.json()).toEqual({ error: "store_unavailable", unavailable: [name] });

      expect(readFileSync(file, "utf8")).toBe("[{ truncated");
    },
  );
});

describe("CORS", () => {
  it("answers an allowed Origin with CORS headers and a disallowed one without", async () => {
    const base = await start();
    const ok = await fetch(`${base}/api/health`, { headers: { Origin: "https://vekbui96.github.io" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://vekbui96.github.io");

    const evil = await fetch(`${base}/api/health`, { headers: { Origin: "https://evil.example" } });
    expect(evil.status).toBe(200); // never blocks; the browser just may not read it
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();

    const preflight = await fetch(`${base}/api/collection/merge`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
    });
    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
  });
});
