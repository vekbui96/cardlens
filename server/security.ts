import { createHash, timingSafeEqual } from "node:crypto";

/**
 * The server's network-facing policy, kept pure so it can be tested without a
 * listening socket. See docs/server-ops.md ("Network exposure").
 */

/** The GitHub Pages origin the app is served from. */
export const PAGES_ORIGIN = "https://vekbui96.github.io";
/** Vite dev, Vite preview, and the isolated e2e port SERVER-PC uses. */
export const DEV_ORIGINS = ["http://localhost:5173", "http://localhost:4173", "http://localhost:5273"];

/**
 * Where to listen. Loopback by default: the only public path is Tailscale
 * Funnel, which runs on this box and proxies to 127.0.0.1:8787, so nothing
 * needs the port on the LAN or the tailnet. It used to bind `::` (every
 * interface, IPv4 too). `HOST` overrides it, e.g. `HOST=0.0.0.0` to reach a dev
 * server from a phone on the LAN.
 *
 * 127.0.0.1 rather than `localhost`: on Windows `localhost` resolves to ::1
 * FIRST, so a client dialling `localhost` waits on a refused ::1 before it
 * tries IPv4 (measured on SERVER-PC 2026-12-02: 2.1s per connection through
 * .NET, 0.26s through curl, 2ms via 127.0.0.1).
 */
export function listenHost(env: NodeJS.ProcessEnv): string {
  const host = (env.HOST ?? "").trim();
  return host || "127.0.0.1";
}

export interface CorsPolicy {
  /** Reflect any Origin (the old default). Only with CORS_STRICT=false. */
  reflectAny: boolean;
  allowed: string[];
}

/**
 * CORS is an allowlist by default. ALLOWED_ORIGINS (comma-separated) when set,
 * exactly; the live service sets it to the Pages origin. Unset (a dev checkout,
 * e2e), the Pages origin plus the localhost dev origins. It used to reflect ANY
 * Origin unless CORS_STRICT=true.
 *
 * `CORS_STRICT=false` is the escape hatch back to reflecting any Origin, kept
 * for the glasses WebView in case it ever presents an unexpected one; it has to
 * be set on purpose. A `*` in ALLOWED_ORIGINS also means "any".
 */
export function corsPolicy(env: NodeJS.ProcessEnv): CorsPolicy {
  const configured = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  const allowed = configured.length > 0 ? configured : [PAGES_ORIGIN, ...DEV_ORIGINS];
  const reflectAny = env.CORS_STRICT === "false" || allowed.includes("*");
  return { reflectAny, allowed: allowed.filter((o) => o !== "*") };
}

/**
 * Whether a request's Origin gets CORS headers. No Origin (curl, the share
 * page's own server-side render, a same-origin request) is not a cross-origin
 * browser request, so there is nothing to allow or refuse. This never blocks a
 * request; it decides whether a browser may READ the answer.
 */
export function originAllowed(origin: string | undefined, policy: CorsPolicy): boolean {
  if (!origin) return true;
  if (policy.reflectAny) return true;
  return policy.allowed.includes(origin);
}

/**
 * `trust proxy` for Express: loopback only. Funnel connects from 127.0.0.1 and
 * sets X-Forwarded-For, so `req.ip` is the real client for Funnel traffic. With
 * `true`, Express trusted X-Forwarded-For from ANY peer, so a client could pick
 * its own `req.ip` per request and walk around the per-IP rate limiter.
 */
export const TRUST_PROXY = "loopback";

/**
 * `trust proxy` for this process: TRUST_PROXY (loopback) unless `TRUSTED_PROXIES` names the
 * proxy, e.g. `loopback,172.30.0.10` for a container behind Caddy on the edge network, where
 * the peer is Caddy's address and loopback alone would put every client in one rate-limit
 * bucket. Comma-separated, in Express's own syntax (addresses, CIDRs, loopback/linklocal/
 * uniquelocal). Never `true`: see TRUST_PROXY.
 */
export function trustProxy(env: NodeJS.ProcessEnv): string {
  const list = (env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.some((s) => s.toLowerCase() === "true" || s === "*")) {
    throw new Error("TRUSTED_PROXIES must name proxies; trusting every peer lets a client pick its own IP");
  }
  return list.length > 0 ? list.join(",") : TRUST_PROXY;
}

/**
 * Bearer token check in constant time. Both sides are hashed first so the
 * comparison is over equal-length buffers and leaks neither the token's
 * content nor its length. An empty expected token never matches (the routes
 * answer 503 before getting here, but fail closed regardless).
 */
export function tokenMatches(presented: string, expected: string): boolean {
  if (!expected) return false;
  const a = createHash("sha256").update(presented, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** The token from an `Authorization: Bearer <token>` header, or "". */
export function bearerToken(header: string | undefined): string {
  const h = header ?? "";
  return h.startsWith("Bearer ") ? h.slice(7) : "";
}
