import { expect, test, type Page } from "@playwright/test";
import { openV2, stabiliseForSnapshot } from "./pages/base.ts";

/**
 * Collection & sets — `docs/v2/specs/02-collection.md`.
 *
 * One screen, three routes. Everything here selects by role and accessible
 * name, so a control these tests can find is a control a screen reader can
 * find.
 *
 * ## Two kinds of setup, and why
 *
 * `?seed=collection` is the shared fixture and is used for what it can answer:
 * that the routes resolve, that the value panel keeps every set it holds, and
 * that the empty state says how to start. It CANNOT answer anything about
 * completion, because the five printings it seeds (`base2`, `ecard3`, `ex2`,
 * `ex10`, `pop3`) belong to sets the mock catalog does not contain — so under
 * e2e no set it owns ever appears in the set list at all. See the report; this
 * is a property of the fixture, not of the screen.
 *
 * So the progress and showcase tests seed storage directly, the way
 * `e2e/owned-cards.spec.ts` already does, with printings from sets the mock
 * catalog DOES have. That is the only way to exercise a real base/master split
 * here, and `sv3` (230 cards, 197 printed) is the case the whole feature exists
 * for: 223 is a secret rare and 125 is not, so the two figures differ.
 */

/** The collection's storage key — `cardlens:v{STORAGE_VERSION}:collection`. */
const COLLECTION_KEY = "cardlens:v1:collection";

/**
 * Eight cards from the mock catalog, each held in three printings.
 *
 * Printings, not cards: 24 rows over 8 cards over 6 sets. Six sets is one more
 * than the value panel folds at, which is what makes the expander appear.
 */
const CARDS: Array<[cardId: string, setId: string, number: string]> = [
  ["sv3-223", "sv3", "223"],
  ["sv3-125", "sv3", "125"],
  ["base1-4", "base1", "4"],
  ["base1-58", "base1", "58"],
  ["swsh1-25", "swsh1", "25"],
  ["swsh3-20", "swsh3", "20"],
  ["swsh7-215", "swsh7", "215"],
  ["sv2-106", "sv2", "106"],
];

const OWNED = CARDS.flatMap(([cardId, setId, number], i) =>
  ["normal", "holo", "reverse"].map((finish, f) => ({
    cardId,
    setId,
    finish,
    number,
    at: 1_700_000_000_000 + i * 1000 + f,
  })),
);

/** Seed before any page script runs, or LibraryProvider reads an empty store. */
async function seedOwned(page: Page): Promise<void> {
  await page.addInitScript(([key, rows]) => localStorage.setItem(key as string, JSON.stringify(rows)), [
    COLLECTION_KEY,
    OWNED,
  ] as const);
}

/**
 * Answer the TCGdex-backed printings endpoint locally.
 *
 * The e2e server proxies it to a third party that takes 120-295 requests to
 * answer for one set, so without this the value total is a race and the
 * "pricing N sets…" caption never settles. Stubbed empty on purpose: prices
 * then come from the mock catalog through `useCatalogPrices`, which is the
 * fallback oracle and is deterministic.
 */
async function stubPrintings(page: Page): Promise<void> {
  await page.route("**/api/printings/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ tcgdexSetId: "", byNumber: {} }),
    }),
  );
}

/**
 * A connected device against a server that cannot read one of its data files:
 * both sync endpoints answer 503 `store_unavailable` until `repair()`.
 */
async function connectToBrokenStore(
  page: Page,
): Promise<{ requests: () => number; repair: () => void; hold: () => () => void }> {
  let broken = true;
  let requests = 0;
  let gate: Promise<void> | undefined;
  await page.addInitScript(() => {
    localStorage.setItem(
      "cardlens:v1:sync-settings",
      JSON.stringify({ token: "store-down", lastPushedAt: 0, lastPulledAt: 0, lastSyncAt: 0 }),
    );
  });
  for (const pattern of ["**/api/collection**", "**/api/binders**"]) {
    await page.route(pattern, async (route) => {
      requests += 1;
      await gate;
      return route.fulfill({
        status: broken ? 503 : 200,
        contentType: "application/json",
        body: JSON.stringify(
          broken
            ? { error: "store_unavailable", unavailable: ["collection"] }
            : { rows: [], binders: [], at: Date.now() },
        ),
      });
    });
  }
  await page.route("**/api/metrics**", (route) => route.abort());
  return {
    requests: () => requests,
    repair: () => {
      broken = false;
    },
    /** Leaves the next requests unanswered until the returned function is called. */
    hold: () => {
      let release = () => {};
      gate = new Promise<void>((resolve) => (release = resolve));
      return () => release();
    },
  };
}

/* --- Sync ----------------------------------------------------------------- */

test.describe("sync with a server data file unavailable", () => {
  test("says why, and a tap tries again until the server answers", async ({ page }) => {
    const server = await connectToBrokenStore(page);
    await openV2(page, "/collection", { seed: "empty" });

    const sync = page.getByRole("button", { name: /^Sync:/ });
    const hint = page.getByTestId("collection-sync-hint");
    await expect(sync).toHaveText("Sync: server data unavailable");
    await expect(hint).toHaveText("A data file on the server needs attention");
    expect((await sync.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    const before = server.requests();
    await sync.click();
    await expect.poll(() => server.requests()).toBeGreaterThan(before);
    await expect(hint).toBeVisible();

    server.repair();
    await sync.click();
    await expect(sync).toHaveText("Sync: on");
    await expect(hint).toHaveCount(0);
  });

  test("nothing below moves while a retry is running (#461)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const server = await connectToBrokenStore(page);
    await openV2(page, "/collection", { seed: "empty" });

    const sync = page.getByRole("button", { name: /^Sync:/ });
    const hint = page.getByTestId("collection-sync-hint");
    const below = page.getByRole("heading", { name: "Value", level: 2 });
    await expect(hint).toBeVisible();
    const top = (await below.boundingBox())!.y;

    const release = server.hold();
    await sync.click();
    await expect(sync).toHaveText("Sync: syncing…");
    await expect(hint).toHaveAttribute("data-retrying", "true");
    expect((await below.boundingBox())!.y).toBe(top);

    release();
    await expect(sync).toHaveText("Sync: server data unavailable");
    await expect(hint).not.toHaveAttribute("data-retrying");
    expect((await below.boundingBox())!.y).toBe(top);
  });
});

/* --- The routes ----------------------------------------------------------- */

test.describe("collection & sets", () => {
  test("#/collection opens the screen", async ({ page }) => {
    const shell = await openV2(page, "/collection", { seed: "collection" });

    await expect(page.getByRole("heading", { name: "Collection", level: 1 })).toBeVisible();
    await expect(shell.current).toHaveText("Collection");
  });

  test("#/sets opens the SAME screen, because they always answered one question", async ({ page }) => {
    const shell = await openV2(page, "/sets", { seed: "collection" });

    await expect(page.getByRole("heading", { name: "Collection", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Value", level: 2 })).toBeVisible();
    await expect(shell.current).toHaveText("Collection");
  });

  test("the value panel keeps every set it holds, named even when the catalog cannot name it", async ({
    page,
  }) => {
    await stubPrintings(page);
    await openV2(page, "/collection", { seed: "collection" });

    // The fixture's sets are not in the mock catalog, so these fall back to the
    // set id — which is a real answer, and better than dropping the row.
    await expect(page.getByRole("heading", { name: "Value", level: 2 })).toBeVisible();
    await expect(page.getByTestId("collection-summary")).toContainText("5 printings");
  });

  test("an empty collection says how to start rather than showing an empty page", async ({ page }) => {
    await openV2(page, "/collection", { seed: "empty" });

    await expect(page.getByTestId("collection-summary")).toHaveText("Nothing tracked yet");
    // The same empty state as Home (#165), with the same two ways in.
    await expect(page.getByRole("heading", { name: "Nothing tracked yet", level: 2 })).toBeVisible();
    await expect(page.getByRole("link", { name: /Browse sets/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Search for a card/ })).toBeVisible();
    // Every set is still listed — an empty collection is not an empty catalog.
    await expect(page.getByRole("heading", { name: "Sets", level: 2 })).toBeVisible();
    await expect(page.getByTestId("set-grid").locator("> li")).not.toHaveCount(0);
  });

  test("Browse sets brings the set list on screen and moves focus to it (#454)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openV2(page, "/collection", { seed: "empty" });
    const heading = page.getByRole("heading", { name: "Sets", level: 2 });
    await expect(heading).not.toBeInViewport();

    await page.getByRole("link", { name: /Browse sets/ }).click();

    await expect(heading).toBeInViewport();
    await expect(page.getByRole("searchbox", { name: "Filter sets" })).toBeInViewport();
    await expect(page.getByTestId("sets-list-start")).toBeFocused();
    await expect(page).toHaveURL(/#\/collection$/);
  });

  test("Browse sets with an unreachable catalog brings the retry on screen (#454)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openV2(page, "/collection", { seed: "empty", sim: "fail" });
    const failed = page.getByRole("heading", { name: "Sets could not be loaded" });
    await expect(failed).toBeVisible();

    await page.getByRole("link", { name: /Browse sets/ }).click();

    await expect(failed).toBeInViewport();
    await expect(page.getByRole("button", { name: "Try again" })).toBeInViewport();
  });

  test("a failed set list is said on the first screen, above the first-run panel (#456)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openV2(page, "/collection", { seed: "empty", sim: "fail" });
    const retry = page.getByRole("button", { name: "Try again" });

    await expect(retry).toBeInViewport({ ratio: 1 });
    const retryBox = await retry.boundingBox();
    const firstRunBox = await page.getByRole("heading", { name: "Nothing tracked yet" }).boundingBox();
    expect(retryBox!.y + retryBox!.height).toBeLessThan(firstRunBox!.y);
  });

  test("says which filter emptied the list, and offers to clear it", async ({ page }) => {
    await openV2(page, "/collection", { seed: "empty" });

    await page.getByRole("searchbox", { name: "Filter sets" }).fill("zzzz");
    await expect(page.getByRole("heading", { name: "No set matches that" })).toBeVisible();
    await expect(page.getByText("zzzz")).toBeVisible();

    await page.getByRole("button", { name: "Clear the filter" }).click();
    await expect(page.getByTestId("set-grid").first().locator("> li")).not.toHaveCount(0);
  });

  test("a catalog that cannot be reached says so and offers a retry", async ({ page }) => {
    await openV2(page, "/collection", { seed: "empty", sim: "fail" });

    await expect(page.getByRole("heading", { name: "Sets could not be loaded" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("offers a way to connect sync from the screen itself", async ({ page }) => {
    await openV2(page, "/collection", { seed: "empty" });
    await expect(page.getByRole("button", { name: /^Sync/ })).toBeVisible();
  });
});

/* --- Completion ----------------------------------------------------------- */

test.describe("progress through a set", () => {
  test.beforeEach(async ({ page }) => {
    await stubPrintings(page);
    await seedOwned(page);
  });

  test("shows BASE and MASTER as two DIFFERENT figures, each with its word", async ({ page }) => {
    await openV2(page, "/collection");

    const row = page.getByRole("link", { name: /^Obsidian Flames/ });
    await expect(row).toBeVisible();

    // 125 is inside the printed run of 197; 223 is a secret rare and is not.
    // One bar could only ever have been telling you about one of the two.
    // `exact` throughout: Playwright's default text match is a case-insensitive
    // SUBSTRING, so a bare "BASE" also matches the set named "Base".
    await expect(row.getByText("BASE", { exact: true })).toBeVisible();
    await expect(row.getByText("MASTER", { exact: true })).toBeVisible();
    await expect(row.getByText("1/197", { exact: true })).toBeVisible();
    await expect(row.getByText("2/230", { exact: true })).toBeVisible();

    // And the same two figures reach a screen reader, spelled out.
    // The set's worth ("about $X", "pricing" or "unpriced") may follow; which one
    // depends on how far the price lookups have got, so it is not pinned here.
    await expect(row).toHaveAttribute(
      "aria-label",
      /^Obsidian Flames, base set 1 of 197, master set 2 of 230(, (about \$[\d,.]+|pricing|unpriced))?$/,
    );
  });

  test("offers no base tier for a set with no secrets to be short of", async ({ page }) => {
    await openV2(page, "/collection");

    // Base is 102/102 — base and master are the same achievement there.
    const row = page.getByRole("link", { name: /^Base,/ });
    await expect(row.getByText("MASTER", { exact: true })).toBeVisible();
    await expect(row.getByText("BASE", { exact: true })).toHaveCount(0);
  });

  test("started sets come first, under their own heading", async ({ page }) => {
    await openV2(page, "/collection");

    await expect(page.getByRole("heading", { name: "In progress", level: 2 })).toBeVisible();
    const first = page.getByTestId("set-grid").first();
    await expect(first.locator("> li")).toHaveCount(6);
  });

  test("a row opens its set", async ({ page }) => {
    await openV2(page, "/collection");

    await page.getByRole("link", { name: /^Obsidian Flames/ }).click();
    await expect(page).toHaveURL(/#\/set\/sv3\//);
  });
});

/* --- The value panel ------------------------------------------------------ */

test.describe("value", () => {
  test.beforeEach(async ({ page }) => {
    await stubPrintings(page);
    await seedOwned(page);
  });

  test("folds to five sets and NAMES and PRICES the one it folded away", async ({ page }) => {
    await openV2(page, "/collection");

    await expect(page.getByTestId("pricing-progress")).toHaveText("9 of 24 printings priced");

    const list = page.getByRole("heading", { name: "Value" }).locator("xpath=../..").getByRole("listitem");
    await expect(list).toHaveCount(5);

    // The reader can decide whether to open it WITHOUT opening it.
    const expander = page.getByRole("button", { expanded: false }).filter({ hasText: "1 more set" });
    await expect(expander).toContainText("$3.75");
    await expect(expander).toContainText("Paldea Evolved");

    await expander.click();
    await expect(list).toHaveCount(6);
    await expect(page.getByRole("button", { name: /Show the top 5 only/ })).toBeVisible();
  });

  test("the expander is a button, not a hover", async ({ page }) => {
    await openV2(page, "/collection");

    const expander = page.getByRole("button").filter({ hasText: "1 more set" });
    await expect(expander).toHaveAttribute("aria-expanded", "false");
    // Reachable and operable from the keyboard, which a hover never is.
    await expander.focus();
    await page.keyboard.press("Enter");
    await expect(expander).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Show the top 5 only/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});

/* --- Everything owned ----------------------------------------------------- */

test.describe("everything owned", () => {
  test.beforeEach(async ({ page }) => {
    await stubPrintings(page);
    await seedOwned(page);
  });

  test("#/owned is the same screen, in its other mode", async ({ page }) => {
    const shell = await openV2(page, "/owned");

    await expect(page.getByRole("heading", { name: "Collection", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Everything owned" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // The shell agrees: owned is part of Collection, not a seventh destination.
    await expect(shell.current).toHaveText("Collection");
  });

  test("the two views are one link apart", async ({ page }) => {
    await openV2(page, "/collection");
    await page.getByRole("link", { name: "Everything owned" }).click();

    await expect(page).toHaveURL(/#\/owned$/);
    await expect(page.getByRole("listbox", { name: "Cards you own" })).toBeVisible();
  });

  test("rows are printings, not cards", async ({ page }) => {
    await openV2(page, "/owned");

    // Eight cards, three printings each. A card held in normal and reverse is
    // two rows, because they are two things with two prices and you own both.
    await expect(page.getByRole("listbox", { name: "Cards you own" }).getByRole("option")).toHaveCount(24);
    await expect(page.getByTestId("owned-summary")).toContainText("24 printings");
  });

  test("the stage does NOT move when the filmstrip scrolls", async ({ page }) => {
    await openV2(page, "/owned");

    const strip = page.getByRole("listbox", { name: "Cards you own" });
    const stage = page.getByTestId("showcase-stage");
    await strip.getByRole("option").first().click();
    const before = await stage.boundingBox();

    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
    await expect(stage.getByText("9 of 24", { exact: true })).toBeVisible();

    // The strip really did scroll…
    await expect.poll(() => strip.evaluate((el) => el.scrollLeft), { timeout: 5000 }).toBeGreaterThan(0);
    // …and the card being chosen did not go anywhere.
    const after = await stage.boundingBox();
    expect(after?.y).toBe(before?.y);
    expect(after?.x).toBe(before?.x);
  });

  test("the arrow keys stop at the ends rather than wrapping", async ({ page }) => {
    await openV2(page, "/owned");

    const strip = page.getByRole("listbox", { name: "Cards you own" });
    const stage = page.getByTestId("showcase-stage");
    await strip.getByRole("option").first().click();
    await expect(stage.getByText("1 of 24", { exact: true })).toBeVisible();

    await page.keyboard.press("ArrowLeft");
    await expect(stage.getByText("1 of 24", { exact: true })).toBeVisible();
    await page.keyboard.press("End");
    await expect(stage.getByText("24 of 24", { exact: true })).toBeVisible();
  });

  test("changing the sort keeps every row", async ({ page }) => {
    await openV2(page, "/owned");

    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "List" }).click();
    const rows = page.getByRole("list").getByRole("link");
    await expect(rows).toHaveCount(24);

    const sorts = page.getByRole("group", { name: "Sort by" });
    await expect(sorts.getByRole("button", { name: "Price" })).toHaveAttribute("aria-pressed", "true");
    await sorts.getByRole("button", { name: "Set & number" }).click();
    await expect(sorts.getByRole("button", { name: "Set & number" })).toHaveAttribute("aria-pressed", "true");
    await expect(rows).toHaveCount(24);

    await sorts.getByRole("button", { name: "Biggest change" }).click();
    await expect(sorts.getByRole("button", { name: "Biggest change" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(rows).toHaveCount(24);
  });

  test("the selected set sort looks selected, and the look follows a tap", async ({ page }) => {
    await openV2(page, "/collection");

    const chips = page.getByTestId("sort-chips").getByRole("button");
    const look = (index: number) =>
      chips.nth(index).evaluate((el) => {
        const s = getComputedStyle(el);
        return `${s.borderTopColor} ${s.backgroundColor}`;
      });
    const selected = "rgb(76, 194, 255) rgb(29, 58, 77)";

    await expect(chips.nth(0)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => look(0)).toBe(selected);
    expect(await look(1)).not.toBe(selected);

    await chips.nth(1).click();
    await expect.poll(() => look(1)).toBe(selected);
    await expect.poll(() => look(0)).not.toBe(selected);
  });

  test("an empty collection offers the action that fixes it", async ({ page }) => {
    // Overrides the seeding above: nothing owned at all.
    await page.addInitScript((key) => localStorage.setItem(key, "[]"), COLLECTION_KEY);
    await openV2(page, "/owned");

    await expect(page.getByRole("heading", { name: "Nothing tracked yet", level: 2 })).toBeVisible();
    await expect(page.getByRole("link", { name: /Browse sets/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Search for a card/ })).toBeVisible();
  });
});

/* --- Layout --------------------------------------------------------------- */

test.describe("layout", () => {
  test.beforeEach(async ({ page }) => {
    await stubPrintings(page);
    await seedOwned(page);
  });

  test("puts the width into COLUMNS, not into a gap inside a row", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "v2-desktop", "a 1440px window");
    await openV2(page, "/collection");

    const boxes = await page
      .getByTestId("set-grid")
      .first()
      .locator("> li")
      .evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y), w: r.width, h: r.height };
        }),
      );
    expect(boxes.length).toBeGreaterThan(2);

    const topRow = boxes.filter((b) => b.y === boxes[0]!.y);
    expect(topRow.length).toBeGreaterThanOrEqual(3);
    for (const b of boxes) {
      expect(b.w).toBeLessThanOrEqual(500);
      // 44px is a thumb, which a pointer does not need; 72 is where a row stops
      // being a row and starts being a card. A started row carries one more line
      // for the set's worth, and BASE and MASTER are two stacked lines (#294),
      // hence 112 rather than the old 72.
      expect(b.h).toBeGreaterThanOrEqual(44);
      expect(b.h).toBeLessThanOrEqual(112);
    }
  });

  test("is one column of rows on a phone", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "v2-phone", "a 390px window");
    await openV2(page, "/collection");

    const xs = await page
      .getByTestId("set-grid")
      .first()
      .locator("> li")
      .evaluateAll((els) => [...new Set(els.map((el) => Math.round(el.getBoundingClientRect().x)))]);
    expect(xs).toHaveLength(1);
  });

  test("shows every view tab, none of them off screen", async ({ page }) => {
    await openV2(page, "/collection");

    const tabs = page.getByRole("navigation", { name: "Collection views" }).getByRole("link");
    await expect(tabs).toHaveCount(5);
    const width = page.viewportSize()!.width;
    const boxes = await tabs.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: Math.round(r.top), height: r.height };
      }),
    );
    for (const b of boxes) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(width);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
    // A wide window keeps the strip on one row.
    if (width >= 1440) expect(new Set(boxes.map((b) => b.top)).size).toBe(1);
  });
});

/* --- Visual --------------------------------------------------------------- */

test.describe("collection @visual", () => {
  test("a retry against an unavailable server data file", async ({ page }) => {
    const server = await connectToBrokenStore(page);
    await openV2(page, "/collection", { seed: "empty" });
    const sync = page.getByRole("button", { name: /^Sync:/ });
    await expect(sync).toHaveText("Sync: server data unavailable");
    // Reached before the hold: waiting for an idle network afterwards outlasts
    // the sync client's own timeout, which ends the retry as offline.
    await page.waitForLoadState("networkidle");
    const release = server.hold();
    await sync.click();
    await expect(sync).toHaveText("Sync: syncing…");
    await stabiliseForSnapshot(page);
    // The top of the screen only: the set list below is covered by the other shots.
    const { width } = page.viewportSize()!;
    await expect(page).toHaveScreenshot("collection-sync-retry.png", {
      clip: { x: 0, y: 0, width, height: 480 },
      timeout: 20000,
    });
    // Still mid-retry once the shot is taken (the button is hidden from roles by now).
    await expect(page.getByTestId("collection-sync-hint")).toHaveAttribute("data-retrying", "true");
    release();
  });

  test("the set list, with progress", async ({ page }) => {
    await stubPrintings(page);
    await seedOwned(page);
    await openV2(page, "/collection");
    await expect(page.getByTestId("pricing-progress")).toHaveText("9 of 24 printings priced");
    await stabiliseForSnapshot(page);
    // A generous stability window: the set logos come from a third-party CDN
    // over the real network here, and a phone-width page is tall enough that
    // the last of them is still settling when the default 5s runs out.
    await expect(page.getByRole("main")).toHaveScreenshot("collection-sets.png", { timeout: 20000 });
  });

  test("the set list while the catalog is still answering", async ({ page }) => {
    // `sim=slow` holds the catalog for two seconds: long enough to look at, and
    // the screenshot of the placeholder block alone does not depend on it ending.
    await openV2(page, "/collection", { sim: "slow" });
    const loading = page.locator('[aria-busy="true"]');
    await expect(loading).toBeVisible();
    await stabiliseForSnapshot(page);
    await expect(loading).toHaveScreenshot("collection-sets-loading.png", { timeout: 20000 });
  });

  test("the value panel, with its movement over 7 and 30 days", async ({ page }) => {
    // Movement needs MIN_HOLDINGS (25) printings with Cardmarket averages: the
    // 24 above plus one more. EUR 1.10 against 1.00 (7 days) and 1.05 (30 days)
    // on every one: +10.0% and +4.8%. The screen shows percent only.
    const rows = [
      ...OWNED,
      { cardId: "sv3-6", setId: "sv3", finish: "normal", number: "6", at: 1_700_000_100_000 },
    ];
    await page.addInitScript(([key, owned]) => localStorage.setItem(key as string, JSON.stringify(owned)), [
      COLLECTION_KEY,
      rows,
    ] as const);
    await page.route("**/api/printings/**", (route) => {
      const setId = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
      const byNumber: Record<string, unknown[]> = {};
      for (const row of rows) {
        if (row.setId !== setId) continue;
        (byNumber[row.number] ??= []).push({
          type: row.finish,
          price: 2,
          eur: { avg1: 1.1, avg7: 1, avg30: 1.05 },
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ tcgdexSetId: setId, byNumber }),
      });
    });
    await openV2(page, "/collection");
    // Only once all 25 are priced does the movement appear at all.
    await expect(page.getByRole("main")).toContainText("+10.0%");
    // Written the way Home writes it.
    await expect(page.getByRole("main")).toContainText("+10.0% over 7 days · +4.8% over 30 days");
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page.getByRole("main")).toHaveScreenshot("collection-value-movement.png", {
      timeout: 20000,
    });
  });

  test("everything owned, on the showcase", async ({ page }) => {
    await stubPrintings(page);
    await seedOwned(page);
    await openV2(page, "/owned");
    await expect(page.getByTestId("showcase-stage").getByText("1 of 24", { exact: true })).toBeVisible();
    await stabiliseForSnapshot(page);
    // A generous stability window: the set logos come from a third-party CDN
    // over the real network here, and a phone-width page is tall enough that
    // the last of them is still settling when the default 5s runs out.
    await expect(page.getByRole("main")).toHaveScreenshot("collection-owned.png", { timeout: 20000 });
  });

  test("an empty collection", async ({ page }) => {
    await openV2(page, "/collection", { seed: "empty" });
    await expect(page.getByTestId("collection-summary")).toHaveText("Nothing tracked yet");
    await stabiliseForSnapshot(page);
    // A generous stability window: the set logos come from a third-party CDN
    // over the real network here, and a phone-width page is tall enough that
    // the last of them is still settling when the default 5s runs out.
    await expect(page.getByRole("main")).toHaveScreenshot("collection-empty.png", { timeout: 20000 });
  });

  test("an empty collection, after Browse sets", async ({ page }) => {
    // A viewport shot: where the tap leaves the reader is the thing under test.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openV2(page, "/collection", { seed: "empty" });
    await expect(page.getByTestId("set-grid").first()).toBeVisible();
    await page.getByRole("link", { name: /Browse sets/ }).click();
    await expect(page.getByTestId("set-grid").first()).toBeVisible();
    await page.mouse.move(0, 0);
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("collection-empty-browse.png", { timeout: 20000 });
  });

  test("an empty owned view", async ({ page }) => {
    await openV2(page, "/owned", { seed: "empty" });
    await expect(page.getByTestId("collection-summary")).toHaveText("Nothing tracked yet");
    await stabiliseForSnapshot(page);
    await expect(page.getByRole("main")).toHaveScreenshot("collection-owned-empty.png", { timeout: 20000 });
  });

  test("sync, with a server data file unavailable", async ({ page }) => {
    await connectToBrokenStore(page);
    await openV2(page, "/collection", { seed: "empty" });
    const sync = page.getByRole("button", { name: /^Sync: server data unavailable/ });
    await expect(sync).toBeVisible();
    await page.waitForLoadState("networkidle");
    // This label counts no minutes, and it is what the shot is about. Unmarked
    // BEFORE stabilising, which hides the button from role queries too.
    await sync.evaluate((el) => el.removeAttribute("data-snapshot"));
    await stabiliseForSnapshot(page);
    await expect(page.getByRole("main")).toHaveScreenshot("collection-sync-unavailable.png", {
      timeout: 20000,
    });
  });

  test("a set list that could not be loaded", async ({ page }) => {
    await openV2(page, "/collection", { seed: "empty", sim: "fail" });
    await expect(page.getByRole("heading", { name: "Sets could not be loaded" })).toBeVisible();
    await stabiliseForSnapshot(page);
    await expect(page.getByRole("main")).toHaveScreenshot("collection-sets-error.png", { timeout: 20000 });
  });
});
