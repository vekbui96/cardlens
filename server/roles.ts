import type { StoreBackend } from "./stores.ts";

/**
 * Which half of the server this process runs: `CARDLENS_ROLE=all|public|owner`, default `all`.
 *
 * Design: plans/2026-12-02-server-architecture/phase3/cardlens-split.md.
 *
 * - `all` (the default) is the server as it has always been: every route in one process, the
 *   same order, the same answers. Deploying the split code with the default changes nothing.
 * - `public` serves only what a stranger may reach: health, the catalog proxy, set information,
 *   printings, sealed, the companion relay, the share page, binder art by id and the metrics
 *   summary. It never mounts a token route (not even to refuse it: an owner path is a 404), and
 *   its SQLite connection is read-only with an authorizer that refuses every write.
 * - `owner` serves the token routes (collection, value history, metrics writes, binders, binder
 *   art upload, recognition, photo identify, Target relay, share management), plus the three
 *   public reads that share a path prefix with them (`GET /api/share/:id`,
 *   `GET /api/binders/images/:id`, `GET /api/metrics/summary`), so an edge can route by path
 *   prefix alone (OWNER_PATH_PREFIXES). It is the only writer of the database.
 */
export type ServerRole = "all" | "public" | "owner";

/** The flag. Anything but all/public/owner throws: a typo must not quietly pick a role. */
export function serverRole(raw: string | undefined = process.env.CARDLENS_ROLE): ServerRole {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "" || v === "all") return "all";
  if (v === "public" || v === "owner") return v;
  throw new Error(`CARDLENS_ROLE must be "all", "public" or "owner", not ${JSON.stringify(raw)}`);
}

/**
 * The split needs the SQLite backend. Two processes on JSON files would each hold their own
 * copy in memory and never see the other's writes (the JSON storage's `changed()` is always
 * false), so a share made on the owner would 404 on the public side until a restart.
 */
export function checkRoleBackend(role: ServerRole, backend: StoreBackend): void {
  if (role !== "all" && backend !== "sqlite") {
    throw new Error(
      `CARDLENS_ROLE=${role} needs CARDLENS_STORE=sqlite: two processes cannot share the JSON stores`,
    );
  }
}

/** Routes this role mounts, by group. `all` mounts every group, in today's order. */
export interface RoleMounts {
  /** Catalog proxy, set information, printings, sealed, the companion relay. */
  publicOnly: boolean;
  /** Share page, binder art by id, metrics summary: public reads, also on the owner. */
  publicReads: boolean;
  /** Every token route, plus the recogniser's bench page and the value-history job. */
  owner: boolean;
}

export function roleMounts(role: ServerRole): RoleMounts {
  return {
    publicOnly: role !== "owner",
    publicReads: true,
    owner: role !== "public",
  };
}

/**
 * Path prefixes an edge (Funnel path mounts, later Caddy) sends to the owner process when the
 * two run split behind one origin (exposure option C in the design doc). Everything else goes
 * to the public process. Matching is by whole path segment: `/api/binders` covers
 * `/api/binders/merge` and `/api/binders/images/<id>`, never `/api/bindersx`.
 */
export const OWNER_PATH_PREFIXES: readonly string[] = [
  "/api/collection",
  "/api/value-history",
  "/api/metrics",
  "/api/binders",
  "/api/share",
  "/api/recognize",
  "/api/cards",
  "/api/target",
];

/** Which process an edge routing by OWNER_PATH_PREFIXES sends a path to. */
export function edgeTarget(path: string): "owner" | "public" {
  return OWNER_PATH_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`)) ? "owner" : "public";
}
