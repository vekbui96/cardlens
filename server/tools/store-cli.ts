/**
 * The store cutover tool (phase3/cardlens-sqlite.md). Run with tsx:
 *
 *   npm run store -- import --data <dir> [--db <file>] [--live]
 *   npm run store -- verify --data <dir> [--db <file>]
 *   npm run store -- export --db <file> --out <dir> [--overwrite] [--live]
 *   npm run store -- backup --db <file> --out <file>
 *
 * `--db` defaults to <data>/cardlens.db. Exit codes: 0 ok, 1 failed or (verify) any difference,
 * 2 usage. The last line is always `RESULT <json>` for scripts. Writing (import, export) into
 * the live data folder needs `--live`: only the cutover script passes it.
 */
import { join, resolve } from "node:path";
import { backupDb, exportJson, importJson, pathsIn, TransferError, verifyStores } from "../storeTransfer.ts";

const LIVE_DATA = resolve("D:/services/data").toLowerCase();

function usage(msg: string): never {
  console.error(`${msg}\nusage: store import|verify|export|backup (see server/tools/store-cli.ts)`);
  console.log(`RESULT ${JSON.stringify({ ok: false, error: msg })}`);
  process.exit(2);
}

function parseArgs(argv: string[]): { cmd: string; opts: Map<string, string | true> } {
  const [cmd, ...rest] = argv;
  if (!cmd) usage("no command");
  const opts = new Map<string, string | true>();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] as string;
    if (!a.startsWith("--")) usage(`unexpected argument ${a}`);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      opts.set(a.slice(2), next);
      i++;
    } else opts.set(a.slice(2), true);
  }
  return { cmd, opts };
}

function str(opts: Map<string, string | true>, name: string): string | undefined {
  const v = opts.get(name);
  if (v === true) usage(`--${name} needs a value`);
  return v;
}

function need(opts: Map<string, string | true>, name: string): string {
  return str(opts, name) ?? usage(`--${name} is required`);
}

/** Refuse to write into the live data folder unless --live. */
function guardLive(target: string, opts: Map<string, string | true>): void {
  const t = resolve(target).toLowerCase();
  if (
    (t === LIVE_DATA || t.startsWith(`${LIVE_DATA}\\`) || t.startsWith(`${LIVE_DATA}/`)) &&
    !opts.has("live")
  ) {
    usage(`${target} is in the live data folder; only the cutover script writes there (--live)`);
  }
}

function main(): void {
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  try {
    if (cmd === "import") {
      const data = need(opts, "data");
      const paths = pathsIn(data, str(opts, "db") ?? join(data, "cardlens.db"));
      guardLive(paths.db, opts);
      const stores = importJson(paths);
      for (const s of stores) {
        console.log(
          `${s.store.padEnd(13)} ${s.present ? "" : "(no file) "}raw ${s.raw ?? "-"}, parsed ${s.parsed}, ` +
            `collapsed ${s.collapsed}, imported ${s.imported}`,
        );
      }
      console.log(`imported into ${paths.db}`);
      console.log(`RESULT ${JSON.stringify({ ok: true, db: paths.db, stores })}`);
      return;
    }
    if (cmd === "verify") {
      const data = need(opts, "data");
      const paths = pathsIn(data, str(opts, "db") ?? join(data, "cardlens.db"));
      const result = verifyStores(paths);
      for (const s of result.stores) {
        const extra = Object.entries(s.stats)
          .map(([k, v]) => `${k} ${v}`)
          .join(", ");
        console.log(
          `${s.store.padEnd(13)} json ${s.json}, sqlite ${s.sqlite}, collapsed ${s.collapsed}, ` +
            `dropped by parser ${s.droppedByParser}${extra ? `, ${extra}` : ""} -> ` +
            `${s.differences.length ? `${s.differences.length} DIFFERENCE(S)` : "same"}`,
        );
        for (const d of s.differences) console.log(`  ! ${d}`);
      }
      console.log(result.ok ? "verify: JSON and SQLite agree" : "verify: DIFFERENCES FOUND");
      console.log(`RESULT ${JSON.stringify(result)}`);
      process.exitCode = result.ok ? 0 : 1;
      return;
    }
    if (cmd === "export") {
      const out = need(opts, "out");
      guardLive(out, opts);
      const stores = exportJson(need(opts, "db"), out, { overwrite: opts.has("overwrite") });
      for (const s of stores)
        console.log(
          `${s.store.padEnd(13)} ${s.skipped ? "skipped (no source file, empty)" : `${s.rows} -> ${s.file}`}`,
        );
      console.log(`RESULT ${JSON.stringify({ ok: true, stores })}`);
      return;
    }
    if (cmd === "backup") {
      const out = need(opts, "out");
      const r = backupDb(need(opts, "db"), out);
      console.log(`snapshot ${out}: ${r.bytes} bytes`);
      console.log(`RESULT ${JSON.stringify({ ok: true, out, bytes: r.bytes })}`);
      return;
    }
    usage(`unknown command ${cmd}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(err instanceof TransferError ? msg : err);
    console.log(`RESULT ${JSON.stringify({ ok: false, error: msg })}`);
    process.exitCode = 1;
  }
}

main();
