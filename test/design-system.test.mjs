/**
 * The shared design system guard (node --test, no dependencies). Runs in `npm run verify` and gates
 * `npm run build` (CI and the Pages deploy).
 *
 * 1. Loading: only src/v2/designSystem.ts imports the package (tokens, the cardlens theme, components), only
 *    V2App and Storybook import that module, and nothing in v1 does (the glasses palette stays its own).
 * 2. The mapping layer (src/v2/tokens.css): every `--v2-*` token aliases a theme role, a theme font or a scale
 *    step, or derives from other `--v2-*` tokens; OWN_TOKENS (exact set) keep a value of their own; theme
 *    primitives are read only here and only those in PRIMITIVE_ALIASES; colour literals only in own tokens.
 * 3. Component styling: background, border, radius and shadow declarations in v2 stylesheets at exactly the
 *    documented COMPONENT_EXCEPTIONS count per file (so they can only go down); no rule restyles a ui-* class.
 * 4. Markup: every ui-* class used exists in the package; the wrappers (Panel, Card, ErrorNotice) use them.
 * 5. Version: the pin is a release tag, the installed copy is that version and unedited, and no newer tag
 *    exists (warns locally or offline; fails in CI, CI set).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  COMPONENT_EXCEPTIONS,
  DS_ENTRY,
  DS_ENTRY_IMPORTERS,
  DS_ENTRY_IMPORTS,
  DS_PACKAGE,
  DS_REPO,
  DS_THEME,
  OWN_TOKENS,
  PRIMITIVE_ALIASES,
  TOKENS_FILE,
  UI_EXCEPTIONS,
} from "./design-system.config.mjs";

// fileURLToPath, not URL.pathname: pathname keeps "%20" for a space (C:\Users\Ve Bui).
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DS = join(ROOT, "node_modules", ...DS_PACKAGE.split("/"));
const CI = Boolean(process.env.CI);

const rel = (f) => relative(ROOT, f).split(sep).join("/");
function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const SRC = walk(join(ROOT, "src"));
const STORYBOOK = walk(join(ROOT, ".storybook"));
const read = (f) => readFileSync(f, "utf8");
const codeFiles = [...SRC, ...STORYBOOK].filter((f) => /\.(ts|tsx)$/.test(f));
const v2Styles = SRC.filter(
  (f) => rel(f).startsWith("src/v2/") && f.endsWith(".css") && rel(f) !== TOKENS_FILE,
);
const allStyles = [...SRC, ...STORYBOOK].filter((f) => f.endsWith(".css"));

// ---- the package's vocabulary ------------------------------------------------------------------------------
const pkgCss = (p) => read(join(DS, "dist", p));
const defined = (css) => new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const themeCss = existsSync(DS) ? pkgCss(`themes/${DS_THEME}.css`) : "";
const rolesAt = themeCss.indexOf("/* Roles");
const ROLES = defined(themeCss.slice(rolesAt));
const THEME_ALL = defined(themeCss);
const THEME_FONTS = new Set([...THEME_ALL].filter((p) => p.startsWith("--font-")));
const PRIMITIVES = new Set([...THEME_ALL].filter((p) => !ROLES.has(p) && !THEME_FONTS.has(p)));
const SCALE = existsSync(DS) ? defined(pkgCss("tokens.css")) : new Set();
const PACKAGE_VARS = new Set([...ROLES, ...THEME_FONTS, ...SCALE]);

// ---- helpers ------------------------------------------------------------------------------------------------
export const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** [prelude, body] for each style rule, descending into @media/@supports. */
export function cssRules(text) {
  const out = [];
  const walkBlock = (t) => {
    let i = 0;
    while (i < t.length) {
      const open = t.indexOf("{", i);
      if (open < 0) break;
      let depth = 0;
      let close = open;
      for (; close < t.length; close++) {
        if (t[close] === "{") depth++;
        else if (t[close] === "}" && --depth === 0) break;
      }
      const prelude = t
        .slice(i, open)
        .replace(/^[\s;]+/, "")
        .trim();
      const body = t.slice(open + 1, close);
      if (/^@(media|supports|container|layer)\b/.test(prelude)) walkBlock(body);
      else if (!prelude.startsWith("@") && !/^(from|to|\d+%)/.test(prelude))
        out.push([prelude.replace(/\s+/g, " "), body]);
      i = close + 1;
    }
  };
  walkBlock(stripComments(text));
  return out;
}
/** [property, value] for each declaration in a rule body. */
export const decls = (body) =>
  [...body.matchAll(/(?:^|;)\s*(-?-?[a-z][a-z0-9-]*)\s*:\s*([^;]*)/g)].map((m) => [m[1], m[2].trim()]);

export const COMPONENT_PROPS =
  /^(background|background-color|background-image|border|border-color|border-width|border-style|border-radius|border-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?(?:-(?:left|right))?(?:-(?:color|width|style|radius))?|box-shadow)$/;

/**
 * How a `--v2-*` value relates to the package: "alias" (one var() of a package name), "primitive" (one var() of a
 * theme primitive), "derived" (only other --v2-* tokens, calc, env, zero), or "own" (a literal of its own).
 */
export function classify(value, { packageVars = PACKAGE_VARS, primitives = PRIMITIVES } = {}) {
  const v = value.trim();
  const one = /^var\((--[a-z0-9-]+)\)$/.exec(v)?.[1];
  if (one && packageVars.has(one)) return "alias";
  if (one && primitives.has(one)) return "primitive";
  // A focus ring is a width, a style and a role: `2px solid var(--focus)`.
  if (/^\d+px solid var\(--[a-z0-9-]+\)$/.test(v) && packageVars.has(/var\((--[a-z0-9-]+)\)/.exec(v)[1]))
    return "alias";
  const rest = v
    .replace(/var\(--v2-[a-z0-9-]+\)/g, "")
    .replace(/env\([a-z-]+,\s*0px\)/g, "")
    .replace(/\b(calc|max|min)\b/g, "");
  if (v.includes("var(--v2-") && /^[\s()+*/-]*$/.test(rest)) return "derived";
  return "own";
}

/** Every `--v2-*` declaration in the mapping layer, with its line. */
function v2Declarations() {
  const lines = read(join(ROOT, TOKENS_FILE)).split(/\r?\n/);
  const out = [];
  let inComment = false;
  lines.forEach((line, i) => {
    const code = line.replace(/\/\*.*?\*\//g, "");
    if (inComment) {
      if (line.includes("*/")) inComment = false;
      return;
    }
    if (code.includes("/*")) {
      inComment = true;
      return;
    }
    const m = /^\s*(--v2-[a-z0-9-]+)\s*:\s*([^;]+);/.exec(code);
    if (m) out.push({ n: i + 1, name: m[1], value: m[2] });
  });
  return out;
}

const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|hwb|color)\(/;

// ---- 1. loading ---------------------------------------------------------------------------------------------
describe("the package loads in one place, for v2 only", () => {
  it(`${DS_ENTRY} imports exactly tokens, the ${DS_THEME} theme and the components`, () => {
    const text = read(join(ROOT, DS_ENTRY));
    const imports = [...text.matchAll(/^import\s+["']([^"']+)["'];/gm)].map((m) => m[1]);
    assert.deepEqual(
      imports,
      DS_ENTRY_IMPORTS.map((p) => `${DS_PACKAGE}/${p}`),
    );
  });

  it("nothing else imports the package", () => {
    const found = codeFiles
      .filter((f) => rel(f) !== DS_ENTRY && !/\.test\.tsx?$/.test(f))
      .filter((f) => read(f).includes(DS_PACKAGE))
      .map(rel);
    assert.deepEqual(found, []);
  });

  it("only V2App and Storybook load the design system module; v1 never does", () => {
    const importers = codeFiles
      .filter((f) => /designSystem(\.ts)?["']/.test(read(f)))
      .map(rel)
      .sort();
    assert.deepEqual(importers, [...DS_ENTRY_IMPORTERS].sort());
  });

  it("no stylesheet @imports the package (it would bypass the v2 split)", () => {
    const found = allStyles.filter((f) => read(f).includes(DS_PACKAGE)).map(rel);
    assert.deepEqual(found, []);
  });
});

// ---- 2. the mapping layer ------------------------------------------------------------------------------------
describe(`${TOKENS_FILE} maps v2 onto the ${DS_THEME} theme`, () => {
  const decl = v2Declarations();

  it("every --v2-* token aliases the package or derives from v2 tokens (OWN_TOKENS aside)", () => {
    const found = decl
      .filter((d) => !(d.name in OWN_TOKENS))
      .map((d) => ({ ...d, kind: classify(d.value) }))
      .filter((d) => d.kind === "own")
      .map((d) => `${TOKENS_FILE}:${d.n} ${d.name}: ${d.value}`);
    assert.deepEqual(found, [], "alias a role or scale step, or document the token in OWN_TOKENS");
  });

  it("aliases name roles and steps the pinned package defines", () => {
    const found = [];
    for (const d of decl) {
      for (const m of d.value.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
        const v = m[1];
        if (v.startsWith("--v2-")) continue;
        if (!PACKAGE_VARS.has(v) && !PRIMITIVES.has(v)) found.push(`${TOKENS_FILE}:${d.n} ${v}`);
      }
    }
    assert.deepEqual(found, []);
  });

  it("theme primitives are read only as documented (PRIMITIVE_ALIASES)", () => {
    const used = new Set(
      decl
        .flatMap((d) => [...d.value.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]))
        .filter((v) => PRIMITIVES.has(v)),
    );
    assert.deepEqual(
      [...used].sort(),
      Object.keys(PRIMITIVE_ALIASES).sort(),
      "PRIMITIVE_ALIASES must list exactly the primitives read",
    );
  });

  it("every OWN_TOKENS entry is still its own value", () => {
    const names = new Set(decl.map((d) => d.name));
    for (const name of Object.keys(OWN_TOKENS)) {
      assert.ok(names.has(name), `${name} is gone: drop it from OWN_TOKENS`);
      const kinds = decl.filter((d) => d.name === name).map((d) => classify(d.value));
      assert.ok(kinds.includes("own"), `${name} now aliases the package: drop it from OWN_TOKENS`);
    }
  });

  it("an own length is not one the shared scale already has (alias the step instead)", () => {
    // only like for like: a v2 space against the shared space steps, a v2 radius against the shared radii
    const steps = (kind) => {
      const px = new Map();
      for (const m of pkgCss("tokens.css").matchAll(
        new RegExp(`(--${kind}[a-z0-9-]*):\\s*([\\d.]+)rem;`, "g"),
      )) {
        px.set(Number(m[2]) * 16, m[1]);
      }
      return px;
    };
    const scales = { space: steps("space"), radius: steps("radius") };
    const found = decl
      .filter((d) => d.name in OWN_TOKENS && /^\d+px$/.test(d.value))
      .map((d) => ({ ...d, kind: /^--v2-(space|radius)-/.exec(d.name)?.[1] }))
      .filter((d) => d.kind && scales[d.kind].has(parseInt(d.value, 10)))
      .map((d) => `${d.name}: ${d.value} is ${scales[d.kind].get(parseInt(d.value, 10))}`);
    assert.deepEqual(found, []);
  });

  it("colour literals appear only in own tokens", () => {
    const found = decl
      .filter((d) => COLOUR.test(d.value) && !(d.name in OWN_TOKENS))
      .map((d) => `${d.n} ${d.name}`);
    assert.deepEqual(found, []);
  });

  it("nothing outside the mapping layer reads a theme primitive", () => {
    const found = [];
    for (const f of [...v2Styles, ...codeFiles.filter((f) => rel(f).startsWith("src/v2/"))]) {
      for (const m of stripComments(read(f)).matchAll(/var\((--[a-z0-9-]+)/g)) {
        if (PRIMITIVES.has(m[1])) found.push(`${rel(f)}: ${m[1]}`);
      }
    }
    assert.deepEqual([...new Set(found)], []);
  });
});

// ---- 3. component styling -----------------------------------------------------------------------------------
describe("component styling lives in the design system", () => {
  for (const file of v2Styles) {
    const name = rel(file);
    it(`${name}: component styling at exactly the documented count`, () => {
      const n = cssRules(read(file)).reduce(
        (a, [, body]) => a + decls(body).filter(([p]) => COMPONENT_PROPS.test(p)).length,
        0,
      );
      const allowed = COMPONENT_EXCEPTIONS[name]?.count ?? 0;
      assert.equal(
        n,
        allowed,
        `${n} background/border/radius/shadow declarations; COMPONENT_EXCEPTIONS allows exactly ${allowed}. ` +
          (n < allowed
            ? "Lower the entry."
            : "Use a ui-* class, or document why the design system cannot cover it."),
      );
    });
  }

  it("every component exception names a real v2 stylesheet and says why", () => {
    for (const [f, { reason }] of Object.entries(COMPONENT_EXCEPTIONS)) {
      assert.ok(existsSync(join(ROOT, f)), `${f} is gone: drop its entry`);
      assert.ok(reason && reason.length > 10, `${f} needs a reason`);
    }
  });

  it("no rule anywhere in src or .storybook restyles a ui-* class (UI_EXCEPTIONS aside)", () => {
    const found = [];
    for (const f of allStyles) {
      for (const [prelude] of cssRules(read(f))) {
        for (const sel of prelude.split(",").map((s) => s.trim())) {
          if (/\bui-[a-z]/.test(sel) && !(sel in UI_EXCEPTIONS)) found.push(`${rel(f)}: ${sel}`);
        }
      }
    }
    for (const f of codeFiles) {
      // styled strings and injected <style> text
      if (/\.ui-[a-z][\w-]*\s*[{,:[]/.test(stripComments(read(f))))
        found.push(`${rel(f)}: a .ui-* selector in code`);
    }
    assert.deepEqual(found, []);
  });
});

// ---- 4. markup ----------------------------------------------------------------------------------------------
describe("markup", () => {
  it("every ui-* class the markup uses exists in the package", () => {
    const shipped = pkgCss("components.css");
    const used = new Set(
      codeFiles
        .filter((f) => /\.tsx$/.test(f))
        .flatMap((f) => [...read(f).matchAll(/(?<![\w/.-])ui-[a-z0-9_-]+/g)].map((m) => m[0]))
        .filter((c) => !c.endsWith("-")),
    );
    const missing = [...used].filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(shipped));
    assert.deepEqual(missing, []);
  });

  it("the shared primitives are wrappers over ui-* classes", () => {
    const surfaces = read(join(ROOT, "src/v2/primitives/surfaces.tsx"));
    assert.ok(
      (surfaces.match(/"ui-card"/g) ?? []).length >= 3,
      "Panel, Card and the inert Card render ui-card",
    );
    assert.match(read(join(ROOT, "src/v2/primitives/errorNotice.tsx")), /ui-button ui-button--primary/);
  });
});

// ---- 5. version ---------------------------------------------------------------------------------------------
const newer = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i];
  return false;
};
const pkg = JSON.parse(read(join(ROOT, "package.json")));
const spec = pkg.devDependencies?.[DS_PACKAGE] ?? pkg.dependencies?.[DS_PACKAGE] ?? "";
const pinned = /^github:vekbui96\/design-system#v(\d+\.\d+\.\d+)$/.exec(spec)?.[1];

describe("the pinned version", () => {
  it("package.json pins a release tag", () => {
    assert.ok(pinned, `${DS_PACKAGE} must be "github:vekbui96/design-system#vX.Y.Z", got "${spec}"`);
  });

  it("the lockfile resolves the same package", () => {
    const lock = JSON.parse(read(join(ROOT, "package-lock.json")));
    const entry = lock.packages?.[`node_modules/${DS_PACKAGE}`];
    assert.ok(entry, "package-lock.json has the design system");
    assert.equal(entry.version, pinned);
    assert.match(entry.resolved ?? "", /github\.com[/:]vekbui96\/design-system\.git#[0-9a-f]{40}$/);
  });

  it("the installed copy is the pinned version", () => {
    assert.ok(existsSync(join(DS, "package.json")), "the package is installed (npm ci)");
    assert.equal(JSON.parse(read(join(DS, "package.json"))).version, pinned);
  });

  it("the installed files are the published ones (nobody edited node_modules)", () => {
    // every component file equals its part of components.css (built from the same source), and every dist CSS
    // file carries the pinned version in its generated header: a hand edit or a copy from another version fails
    const bundle = pkgCss("components.css");
    for (const f of readdirSync(join(DS, "dist", "components"))) {
      const text = pkgCss(`components/${f}`);
      assert.ok(
        bundle.includes(text.replace(/^\/\*[\s\S]*?\*\/\s*/, "").trim()),
        `components/${f} differs from components.css`,
      );
      assert.ok(text.includes(`${DS_PACKAGE} ${pinned}`), `components/${f} is not v${pinned}`);
    }
    for (const f of ["tokens.css", `themes/${DS_THEME}.css`, "components.css"]) {
      assert.ok(pkgCss(f).includes(`${DS_PACKAGE} ${pinned}`), `${f} is not v${pinned}`);
    }
  });

  it("the pin is the latest tag (warns locally, fails in CI)", () => {
    let tags;
    try {
      tags = execFileSync("git", ["ls-remote", "--tags", "--refs", DS_REPO], {
        encoding: "utf8",
        timeout: 15000,
        stdio: ["ignore", "pipe", "ignore"],
      })
        .split("\n")
        .map((l) => l.match(/refs\/tags\/v(\d+\.\d+\.\d+)$/)?.[1])
        .filter(Boolean);
    } catch {
      if (CI) throw new Error("could not list the design system's tags");
      console.warn("design system: offline, skipped the latest-tag check");
      return;
    }
    assert.ok(tags.length > 0, "the design system has release tags");
    const latest = tags.reduce((a, b) => (newer(b, a) ? b : a));
    if (pinned && newer(latest, pinned)) {
      const msg = `design system v${pinned} is pinned but v${latest} is out: update the pin in package.json`;
      if (CI) throw new Error(msg);
      console.warn("WARNING: " + msg);
    }
  });
});

// ---- the detectors themselves --------------------------------------------------------------------------------
describe("the guard catches what it should", () => {
  const ctx = {
    packageVars: new Set(["--surface", "--space-4", "--focus"]),
    primitives: new Set(["--ground-sunken"]),
  };
  it("classifies token values", () => {
    assert.equal(classify("var(--surface)", ctx), "alias");
    assert.equal(classify("2px solid var(--focus)", ctx), "alias");
    assert.equal(classify("var(--ground-sunken)", ctx), "primitive");
    assert.equal(classify("var(--v2-space-4)", ctx), "derived");
    assert.equal(classify("calc(var(--v2-header-h) + var(--v2-safe-top))", ctx), "derived");
    assert.equal(classify("#141922", ctx), "own");
    assert.equal(classify("16px", ctx), "own");
    assert.equal(classify("var(--not-a-role)", ctx), "own");
    assert.equal(classify("calc(var(--v2-space-4) + 3px)", ctx), "own");
  });
  it("counts component declarations", () => {
    const n = (css) =>
      cssRules(css).reduce((a, [, b]) => a + decls(b).filter(([p]) => COMPONENT_PROPS.test(p)).length, 0);
    assert.equal(
      n(
        ".a { background: red; border-top-left-radius: 2px; color: x } @media (x) { .b { box-shadow: none } }",
      ),
      3,
    );
    assert.equal(n(".a { padding: 1px; border-spacing: 0 } /* .c { border: 0 } */"), 0);
    assert.equal(n(".a { border-inline-start-color: red; border-bottom: 0 }"), 2);
  });
});
