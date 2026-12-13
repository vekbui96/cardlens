/**
 * The shared design system (@vekbui96/design-system, pinned to a release tag in
 * package.json), loaded for v2 only.
 *
 * - `tokens.css`: the shared scale (space, radii, tap size, motion, type steps).
 * - `themes/cardlens.css`: CardLens's palette and the semantic roles (`--bg`,
 *   `--surface`, `--accent`, ...). Dark only: the theme is v2's own palette.
 * - `components.css`: every `ui-*` component. The v2 primitives are thin
 *   wrappers that put these classes on their markup.
 *
 * `src/v2/tokens.css` maps the `--v2-*` names every screen already uses onto
 * these roles and scale steps, so a colour or a step changes in ONE place: the
 * design system (Ve's repo), then the pin here moves.
 *
 * v1 never imports this. Its glasses palette is built for an additive display
 * (black is transparent) and stays in `src/styles/`; this module sits behind
 * the same lazy import as the rest of v2 (`scripts/check-v2-split.mjs`).
 * `test/design-system.test.mjs` enforces all of it.
 */
import "@vekbui96/design-system/tokens.css";
import "@vekbui96/design-system/themes/cardlens.css";
import "@vekbui96/design-system/components.css";
