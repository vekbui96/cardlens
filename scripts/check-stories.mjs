#!/usr/bin/env node
/**
 * Fail when a shared component has no Storybook story.
 *
 * "Shared" means the two places screens take components from: `src/components/`
 * (v1) and `src/v2/primitives/` (the v2 vocabulary). Every PascalCase
 * component exported from a `.tsx` file there must be imported by at least one
 * `*.stories.tsx` under `src/`. Several components can share a story file —
 * `States.stories.tsx` covers LoadingState, ErrorState and EmptyState — so the
 * check is by exported name, not by file name.
 *
 * Run by `npm run check:stories`, by `build-storybook`, and by `npm run verify`.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");
const SHARED = [join(SRC, "components"), join(SRC, "v2", "primitives")];

/** Exported on purpose without a story, with the reason. Keep this short. */
const EXEMPT = new Map([]);

const isStory = (f) => /\.stories\.tsx?$/.test(f);
const isTest = (f) => /\.(test|spec)\.tsx?$/.test(f);

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

// Top level of each shared folder only: `src/components/dev/` is the dev panel, not a shared component.
const componentFiles = SHARED.flatMap((dir) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".tsx") && !isStory(f) && !isTest(f))
    .map((f) => join(dir, f)),
);

const exported = [];
for (const file of componentFiles) {
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/^export (?:function|const) ([A-Z][A-Za-z0-9]*)/gm)) {
    exported.push({ name: m[1], file });
  }
}

const imported = new Set();
for (const file of walk(SRC)) {
  if (!isStory(file)) continue;
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from/g)) {
    for (const part of m[1].split(",")) {
      const name = part
        .trim()
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (name) imported.add(name);
    }
  }
}

const missing = exported.filter(({ name }) => !imported.has(name) && !EXEMPT.has(name));
if (missing.length > 0) {
  console.error(`check-stories: ${missing.length} shared component(s) have no story:`);
  for (const { name, file } of missing) console.error(`  - ${name} (${relative(ROOT, file)})`);
  console.error("Add a *.stories.tsx that imports it (synthetic data only; see src/stories/fixtures.ts).");
  process.exit(1);
}
console.log(`check-stories: all ${exported.length} shared components have a story.`);
