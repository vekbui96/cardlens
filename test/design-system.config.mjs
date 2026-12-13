// CardLens's documented exceptions to the shared design system (@vekbui96/design-system).
// test/design-system.test.mjs enforces the rules and fails on any exception that is no longer used.
//
// The rule: v2's colours, fonts, spacing, radii and component styling come from the package (the `cardlens`
// theme). Each entry below says why CardLens still needs something of its own. When the design system gains a
// matching role, token or component, move to it and drop (or lower) the entry. Changes to the design system are
// Ve's: never from here, never from the innovation loop.
//
// Scope: v2 (src/v2, the web/phone UI). v1 is out of scope on purpose: its palette and type are built for the
// glasses' 600x600 additive display, where black is transparent (src/styles/tokens.css), and the legacy web
// shell (src/styles/web-theme.css) is being replaced by v2. The test checks that v1 never loads the package.

export const DS_PACKAGE = "@vekbui96/design-system";
/** The only repository whose tags the pin may point at. */
export const DS_REPO = "https://github.com/vekbui96/design-system.git";
export const DS_THEME = "cardlens";

/** The one module that loads the package's CSS, and the only two places that import it. */
export const DS_ENTRY = "src/v2/designSystem.ts";
export const DS_ENTRY_IMPORTS = ["tokens.css", `themes/${DS_THEME}.css`, "components.css"];
export const DS_ENTRY_IMPORTERS = ["src/v2/V2App.tsx", ".storybook/preview.tsx"];

/** The mapping layer: `--v2-*` names onto the theme's roles and the shared scale. */
export const TOKENS_FILE = "src/v2/tokens.css";

/**
 * Theme primitives the mapping layer reads because the cardlens theme has no role for them yet. Nothing else
 * may read a primitive. Each is a request for the design system (a role).
 */
export const PRIMITIVE_ALIASES = {
  "--ground-sunken":
    "--v2-surface-sunken: the inset surface of fields, selects, card art and meter tracks; no role (request: a sunken/field surface role)",
  "--edge-strong":
    "--v2-border-strong: field and select borders, the sheet handle; the theme's --line-strong is the dimmer text grey #6b7787, not this edge",
  "--fg-dim":
    "--v2-fg-dim: placeholder, disabled and 'unpriced' text, dimmer than --text-muted; no role (the value is the theme's --line-strong, which is a line, not text)",
  "--gold": "--v2-gold: the 'set complete' reward colour; only reachable as --tint-stone-fg, an icon tint",
};

/**
 * `--v2-*` tokens that keep a value of their own (no matching role or scale step), with the reason. Every other
 * `--v2-*` token must alias the package (or be derived from other `--v2-*` tokens).
 */
export const OWN_TOKENS = {
  "--v2-focus-offset": "the focus ring's 2px offset; the scale has no focus-offset token",
  "--v2-fs-display": "CardLens's compact type scale (32px); the shared steps are 28 and 40px",
  "--v2-fs-title": "compact type scale (24px); the shared steps are 22 and 28px",
  "--v2-fs-body": "15px body text, tuned on the phone; the shared --text-base is 17px",
  "--v2-fs-small": "compact type scale (13px); the smallest shared step is 14px",
  "--v2-fs-tiny": "chips and pocket captions (11px); no shared step this small",
  "--v2-fs-field": "16px, the iOS no-zoom floor for inputs; the shared --text-base is 17px",
  "--v2-lh-tight": "1.2 headings; the shared --leading-tight is 1.15",
  "--v2-fw-medium": "550, v2's emphasis weight; the shared steps are 500 and 600",
  "--v2-fw-bold": "700 for numbers and titles; the shared scale stops at semibold 600",
  "--v2-space-0": "an explicit zero step (0px) so spacing props stay on the token scale",
  "--v2-radius-lg": "16px, the bottom sheet's top corners; the largest shared radius is 10px",
  "--v2-shadow-lg": "the sheet's deep shadow; the theme has one shadow role (--shadow-raised)",
  "--v2-dur-fast": "120ms press/hover; the shared --duration is 150ms",
  "--v2-dur": "200ms panel and meter motion; the shared --duration is 150ms",
  "--v2-dur-shimmer": "1400ms skeleton shimmer loop; no shared idle-loop duration",
  "--v2-card-aspect": "the Pokémon card's 5:7 ratio: CardLens geometry",
  "--v2-pocket": "binder pocket size: CardLens geometry",
  "--v2-pocket-lg": "binder pocket size on wide windows: CardLens geometry",
  "--v2-pocket-max": "life-size card cap (63mm): CardLens geometry",
  "--v2-pick": "picker tray thumbnail: CardLens geometry",
  "--v2-viewport": "v2's viewport width (v1 sets 600px for the glasses)",
  "--v2-header-h": "the v2 shell header height",
  "--v2-safe-top": "safe-area inset (notch), a token so tests can simulate one",
  "--v2-safe-left": "safe-area inset (notch)",
  "--v2-safe-right": "safe-area inset (notch)",
  "--v2-rail-w": "the desktop side panel width",
  "--v2-create-w": "the first-run create-binder card width",
};

/**
 * v2 stylesheets that style components of their own (background, border, radius, shadow declarations): the
 * exact count per file, so it can only go down. The design system has no component for these yet, or its
 * component would change the look Ve asked to keep. When a piece moves onto a ui-* class, lower the count.
 */
export const COMPONENT_EXCEPTIONS = {
  "src/v2/primitives/primitives.module.css": {
    count: 54,
    reason:
      "Panel 'raised' tone and the quiet panel's hairline; the tappable Card's hover/press/selected states (ui-card has none); ErrorNotice's outlined box and busy retry (ui-notice is filled, ui-button has no aria-disabled state); Field and Select (sunken fill, --edge-strong border, 16px: ui-input differs in all three); CardArt; Meter (no shared meter); Chip (11px outlined pill: ui-badge/ui-chip are filled and 44px); Rail; the div-based bottom Sheet with keyboard lift (ui-dialog--sheet needs <dialog>); the shimmer Skeleton (ui-skeleton is a pulse)",
  },
  "src/v2/shell/V2Shell.module.css": {
    count: 26,
    reason:
      "the v2 shell: sticky header, version switch, scrolling nav pills, offline/sync status; ui-header and ui-chip differ in size and states",
  },
  "src/v2/shell/reset.css": { count: 1, reason: "the page canvas (body background --v2-bg)" },
  "src/v2/dev/Workshop.module.css": { count: 7, reason: "the dev-only primitives workshop page" },
  "src/v2/screens/addmany/addmany.module.css": {
    count: 16,
    reason: "add-many: CSV drop zone, preview rows, result tiles",
  },
  "src/v2/screens/binder/binder.module.css": {
    count: 47,
    reason:
      "binder pages: pockets, spreads, page tabs, picker tray, cover art, settings, share preview; CardLens-specific",
  },
  "src/v2/screens/binders/binders.module.css": {
    count: 23,
    reason: "binder shelf: covers, tiles, create-binder card",
  },
  "src/v2/screens/collection/collection.module.css": {
    count: 29,
    reason: "collection: value panel rows, set tiles with progress, owned grid, showcase, backup section",
  },
  "src/v2/screens/details/CardDetailsScreen.module.css": {
    count: 18,
    reason: "card details: printing rows, price table, want toggle",
  },
  "src/v2/screens/home/Home.module.css": {
    count: 18,
    reason: "home: value hero, range chips, chart area, movers",
  },
  "src/v2/screens/insights/insights.module.css": { count: 4, reason: "insights: ranked rows" },
  "src/v2/screens/scan/scan.module.css": {
    count: 35,
    reason: "scanner: camera frame, capture button, candidate tiles, review rows; no shared equivalents",
  },
  "src/v2/screens/sealed/sealed.module.css": { count: 5, reason: "sealed products list" },
  "src/v2/screens/search/SearchScreen.module.css": {
    count: 18,
    reason: "search: result tiles, filters, suggestions",
  },
  "src/v2/screens/set/set.module.css": { count: 16, reason: "set: card grid tiles, owned marks, filters" },
  "src/v2/screens/share/share.module.css": { count: 18, reason: "shared binder/showcase pages" },
  "src/v2/screens/target/target.module.css": { count: 13, reason: "Target stock watch rows" },
  "src/v2/screens/tradebuilder/tradebuilder.module.css": {
    count: 18,
    reason: "trade builder: two-sided lists, totals",
  },
  "src/v2/screens/wantlist/wantlist.module.css": { count: 8, reason: "want list: shopping rows, budget bar" },
};

/** Rules that restyle a shared ui-* class, with the reason. None today. */
export const UI_EXCEPTIONS = {};
