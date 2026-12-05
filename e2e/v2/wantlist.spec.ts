import { expect, test, type Page } from "@playwright/test";
import { openV2, stabiliseForSnapshot } from "./pages/base.ts";

/**
 * The Want list (#146, spec #142): every card missing from the sets you have
 * started, grouped by set and priced.
 *
 * The collection is three cards from sets the mock catalog knows, and the
 * stubbed `/api/printings` gives each set a few more numbers: Obsidian Flames is
 * missing a priced card the catalog names and an unpriced one it does not,
 * Base is missing one priced card, Evolving Skies is complete (so it is left
 * out). Runs at 390 and 1440 (the `v2-phone` and `v2-desktop` projects).
 */

/** The collection's storage key — `cardlens:v{STORAGE_VERSION}:collection`. */
const COLLECTION_KEY = "cardlens:v1:collection";

const OWNED: Array<[string, string, string, string]> = [
  ["sv3-125", "sv3", "125", "holo"],
  ["base1-58", "base1", "58", "normal"],
  ["swsh7-215", "swsh7", "215", "holo"],
];

/** Printings per set: number -> [finish, USD price or none]. */
const PRINTINGS: Record<string, Record<string, Array<[string, number | null]>>> = {
  sv3: {
    "125": [["holo", 8.11]],
    "201": [["normal", null]],
    "223": [
      ["holo", 58.42],
      ["normal", 61],
    ],
  },
  base1: {
    "4": [["holo", 300]],
    "58": [["normal", 1.5]],
  },
  swsh7: { "215": [["holo", 80]] },
  // Not started, not chased: only its wanted card is listed.
  swsh3: { "20": [["holo", 12.5]] },
  // Not started: only listed once it is chased.
  swsh1: {
    "1": [["normal", null]],
    "25": [["holo", 20]],
  },
};

/** The goals store's key (`src/storage/goals.ts`). */
const GOALS_KEY = "cardlens:v1:goals:v1";

async function seedChased(page: Page): Promise<void> {
  await page.addInitScript(([key, goals]) => localStorage.setItem(key as string, JSON.stringify(goals)), [
    GOALS_KEY,
    // One wanted card from a set that is neither collected nor chased.
    { v: 1, sets: [{ setId: "swsh1", scope: "base" }], cards: ["swsh3-20"] },
  ] as const);
}

async function seedWantList(page: Page): Promise<void> {
  const rows = OWNED.map(([cardId, setId, number, finish], i) => ({
    cardId,
    setId,
    finish,
    number,
    at: 1_700_000_000_000 + i * 1000,
  }));
  await page.addInitScript(([key, owned]) => localStorage.setItem(key as string, JSON.stringify(owned)), [
    COLLECTION_KEY,
    rows,
  ] as const);
  await page.route("**/api/printings/**", (route) => {
    const setId = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    const byNumber: Record<string, unknown[]> = {};
    for (const [number, printings] of Object.entries(PRINTINGS[setId] ?? {})) {
      byNumber[number] = printings.map(([type, price]) => ({ type, ...(price === null ? {} : { price }) }));
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ tcgdexSetId: setId, byNumber }),
    });
  });
}

/**
 * Obsidian Flames' printings fail on our server and upstream, and one wanted
 * card is not in the catalog. Call after `seedWantList`: later routes win.
 */
async function seedFailures(page: Page): Promise<void> {
  await page.addInitScript(([key, goals]) => localStorage.setItem(key as string, JSON.stringify(goals)), [
    GOALS_KEY,
    { v: 1, sets: [], cards: ["swsh3-999"] },
  ] as const);
  await page.route("**/api/printings/sv3*", (route) => route.fulfill({ status: 500, body: "" }));
  await page.route("https://api.tcgdex.net/**", (route) => route.abort());
}

/** A saved Set filter on a set known only from one wanted card, which is not in the catalog. */
async function seedFailedWantedSet(page: Page): Promise<void> {
  await page.addInitScript(
    (entries) => {
      for (const [key, value] of entries) localStorage.setItem(key as string, JSON.stringify(value));
    },
    [
      [GOALS_KEY, { v: 1, sets: [], cards: ["swsh3-999"] }],
      ["cardlens:v1:want-filters", { setId: "swsh3", rarities: [], sort: "set" }],
    ],
  );
  await page.route("https://api.tcgdex.net/**", (route) => route.abort());
}

/**
 * Obsidian Flames (197 base of 230) chased as a base-set goal: #150 is a missing
 * base card, #201 and #223 are secret rares. Goals are seeded only when absent,
 * so a choice made in the test survives its reloads.
 */
async function seedBaseChase(page: Page): Promise<void> {
  await seedWantList(page);
  await page.addInitScript(
    ([key, goals]) => {
      if (!localStorage.getItem(key as string)) localStorage.setItem(key as string, goals as string);
    },
    [GOALS_KEY, JSON.stringify({ v: 1, sets: [{ setId: "sv3", scope: "base" }], cards: [] })] as const,
  );
  await page.route("**/api/printings/sv3*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tcgdexSetId: "sv3",
        byNumber: {
          "125": [{ type: "holo", price: 8.11 }],
          "150": [{ type: "normal", price: 3 }],
          "201": [{ type: "normal" }],
          "223": [{ type: "holo", price: 58.42 }],
        },
      }),
    }),
  );
}

const SV3_ROUTE = "/set/sv3/Obsidian%20Flames";

const HEADLINE = "To finish: 3 cards missing across 2 sets, 2 priced, about $358.42, 1 unpriced";

test.describe("want list", () => {
  test("opens from Home's progress panel", async ({ page }) => {
    await seedWantList(page);
    const shell = await openV2(page, "/");
    await page.getByRole("link", { name: /^Want list/ }).click();
    expect(page.url()).toContain("#/wantlist");
    await expect(page.getByRole("heading", { name: "Want list", level: 1 })).toBeVisible();
    await expect(shell.current).toHaveText("Home");
  });

  test("adds up every started set, grouped by set, unpriced cards stated", async ({ page }) => {
    await seedWantList(page);
    await openV2(page, "/wantlist");
    const main = page.getByRole("main");
    await expect(page.getByTestId("want-headline")).toHaveText(HEADLINE);
    await expect(main.getByRole("heading", { name: "Obsidian Flames", level: 2 })).toBeVisible();
    await expect(main).toContainText("2 missing, about $58.42, 1 unpriced");
    await expect(main).toContainText("1 missing, about $300.00");
    await expect(main).toContainText("Unpriced");
    await expect(main).not.toContainText("$0.00");
    // A finished set is not on a want list.
    await expect(main.getByRole("heading", { name: "Evolving Skies" })).toHaveCount(0);
  });

  test("a set filter and a sort narrow the list, add up what is shown and survive a reload", async ({
    page,
  }) => {
    await seedWantList(page);
    await openV2(page, "/wantlist");
    const main = page.getByRole("main");
    await expect(page.getByTestId("want-headline")).toHaveText(HEADLINE);
    await main.getByRole("button", { name: "Most expensive first" }).click();
    await main.getByLabel("Set").selectOption("base1");
    await expect(page.getByTestId("want-headline")).toHaveText("Showing 1 card, about $300.00");
    await expect(main.getByRole("heading", { name: "Obsidian Flames" })).toHaveCount(0);

    await page.reload();
    await expect(page.getByTestId("want-headline")).toHaveText("Showing 1 card, about $300.00");
    await expect(main.getByLabel("Set")).toHaveValue("base1");
    await expect(main.getByRole("button", { name: "Most expensive first" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await main.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByTestId("want-headline")).toHaveText(HEADLINE);
  });

  test("Want on a card lists it under Wanted cards, and tapping again removes it", async ({ page }) => {
    await seedWantList(page);
    await openV2(page, "/card/swsh3-20");
    const want = page.getByRole("button", { name: "+ Want" });
    const box = await want.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    await want.click();
    const wanted = page.getByRole("button", { name: "✓ Wanted" });
    expect(await wanted.boundingBox()).toEqual(box);

    // The full v2 URL: a bare "#/..." resolves against the base URL and drops `?v=2`.
    await page.goto("/?v=2#/wantlist");
    const row = page.getByRole("main").locator('a[href="#/card/swsh3-20"]');
    await expect(row).toContainText("$12.50");

    await row.click();
    await page.getByRole("button", { name: "✓ Wanted" }).click();
    await page.goto("/?v=2#/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(HEADLINE);
    await expect(page.getByRole("heading", { name: "Wanted cards" })).toHaveCount(0);
  });

  test("a set that did not load is named in Shopping view and Try again brings it back", async ({ page }) => {
    await seedWantList(page);
    await seedFailures(page);
    await openV2(page, "/wantlist");
    await expect(page.getByRole("main")).toContainText("1 set could not be loaded");
    await page.getByRole("button", { name: "Shopping view" }).click();
    const retry = page.getByRole("button", { name: "Try again" });
    expect((await retry.boundingBox())?.height).toBeGreaterThanOrEqual(44);

    await page.unroute("**/api/printings/sv3*");
    await retry.click();
    await expect(page.getByRole("checkbox", { name: /Charizard ex/ })).toBeVisible();
    await expect(page.getByText(/so missing from this list: wanted card swsh3-999\./)).toBeVisible();
    await expect(page.getByLabel("Shopping budget (USD)")).toBeVisible();
  });

  test("a saved set stays picked when its one wanted card does not load", async ({ page }) => {
    await seedWantList(page);
    await seedFailedWantedSet(page);
    await openV2(page, "/wantlist");
    await page.getByRole("button", { name: "Shopping view" }).click();
    const main = page.getByRole("main");
    const set = main.getByLabel("Set");
    const line = main.getByText("The wanted card from this set did not load.");
    await expect(line).toBeVisible();
    await expect(set).toHaveValue("swsh3");
    await expect(main.getByRole("checkbox")).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Copy shopping list" })).toHaveCount(0);

    // The card is not in the mock catalog, so it fails again; loading on retry is a unit test.
    await main.getByRole("button", { name: "Try again" }).click();
    await expect(line).toBeVisible();
    await expect(set).toHaveValue("swsh3");

    await set.selectOption("");
    await expect(main.getByRole("checkbox", { name: /Charizard ex/ })).toBeVisible();
    await expect(line).toHaveCount(0);
  });

  test("Shopping view offers the set and rarity of a single wanted card", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    const main = page.getByRole("main");
    const set = main.getByLabel("Set");
    const full = "To finish: 5 cards missing across 3 sets, 3 priced, about $378.42, 2 unpriced";
    await expect(page.getByTestId("want-headline")).toHaveText(full);
    // Outside Shopping view the menu lists only started and chased sets.
    await expect(set.locator("option", { hasText: "Darkness Ablaze" })).toHaveCount(0);

    await page.getByRole("button", { name: "Shopping view" }).click();
    await expect(set.locator("option", { hasText: "Darkness Ablaze" })).toHaveCount(1);
    const rarity = main.getByRole("button", { name: "Rare Holo VMAX" });
    await rarity.click();
    await expect(main.getByRole("checkbox")).toHaveCount(1);
    await expect(page.getByTestId("want-singles")).toHaveText("plus 1 wanted card · $12.50");
    await rarity.click();

    await set.selectOption("swsh3");
    await expect(main.getByRole("checkbox", { name: /Charizard VMAX/ })).toBeVisible();
    await expect(main.getByRole("checkbox")).toHaveCount(1);
    await expect(page.getByTestId("want-singles")).toHaveText("plus 1 wanted card · $12.50");

    // Off again: the singles-only set reads as All sets, and comes back with Shopping view.
    await page.getByRole("button", { name: "Shopping view" }).click();
    await expect(set).toHaveValue("");
    await expect(page.getByTestId("want-headline")).toHaveText(full);
    await expect(main.getByRole("heading", { name: "Obsidian Flames", level: 2 })).toBeVisible();
    await page.getByRole("button", { name: "Shopping view" }).click();
    await expect(set).toHaveValue("swsh3");
  });

  test("a rarity only a wanted card has is ignored outside Shopping view, and kept", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    const main = page.getByRole("main");
    const full = "To finish: 5 cards missing across 3 sets, 3 priced, about $378.42, 2 unpriced";
    const chip = page.getByRole("button", { name: "Shopping view" });
    const rarity = main.getByRole("button", { name: "Rare Holo VMAX" });
    await expect(page.getByTestId("want-headline")).toHaveText(full);
    await chip.click();
    await rarity.click();
    await expect(main.getByRole("checkbox")).toHaveCount(1);

    await chip.click();
    await expect(page.getByTestId("want-headline")).toHaveText(full);
    await expect(main.getByRole("heading", { name: "Obsidian Flames", level: 2 })).toBeVisible();
    await expect(rarity).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
    // Another change made here does not drop the ignored choice.
    await main.getByRole("button", { name: "Most expensive first" }).click();
    await main.getByRole("button", { name: "Rare Holo", exact: true }).click();
    await main.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByTestId("want-headline")).toHaveText(full);

    await page.reload();
    await expect(page.getByTestId("want-headline")).toHaveText(full);
    if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
    await expect(rarity).toHaveAttribute("aria-pressed", "true");
    await expect(main.getByRole("checkbox")).toHaveCount(1);
  });

  test("the shopping view's Set filter applies to single wanted cards too", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    const main = page.getByRole("main");
    await page.getByRole("button", { name: "Shopping view" }).click();
    // Three priced set cards ($378.42) and the $12.50 wanted single.
    await expect(main).toContainText("$390.92 in all");
    await expect(main.getByRole("checkbox")).toHaveCount(4);

    await main.getByLabel("Set").selectOption("base1");
    await expect(main).toContainText("$300.00 in all");
    await expect(main.getByRole("checkbox")).toHaveCount(1);

    await main.getByRole("button", { name: "Clear filters" }).click();
    await expect(main).toContainText("$390.92 in all");
  });

  test("the shopping view keeps its budget and ticks across a card visit and off and on", async ({
    page,
  }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    const main = page.getByRole("main");
    const chip = page.getByRole("button", { name: "Shopping view" });
    const budget = page.getByLabel("Shopping budget (USD)");
    const kept = async () => {
      await expect(chip).toHaveAttribute("aria-pressed", "true");
      await expect(budget).toHaveValue("350");
      await expect(main.getByRole("checkbox").first()).toBeChecked();
      await expect(page.getByTestId("shopping-total")).toHaveText("Picked: 1 card, $300.00");
    };
    await chip.click();
    await budget.fill("350");
    // Every priced row has arrived before one is ticked, so "first" stays the same card.
    await expect(main).toContainText("$390.92 in all");
    await main.getByRole("checkbox").first().check();
    await kept();

    await main
      .getByRole("link", { name: /Unpriced/ })
      .first()
      .click();
    // Count, not visibility: while the card screen's chunk loads, Suspense only hides the Want list.
    await expect(page.getByTestId("shopping-total")).toHaveCount(0);
    await page.goBack();
    await kept();

    await chip.click();
    await expect(budget).toHaveCount(0);
    await chip.click();
    await kept();

    await page.reload();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
  });

  test("a shopping row shows its whole finish at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    await page.getByRole("button", { name: "Shopping view" }).click();
    const main = page.getByRole("main");
    await expect(main.getByRole("checkbox")).toHaveCount(4);

    const detail = main.getByText(/^Obsidian Flames · #223 · /);
    await expect(detail).toContainText("Holofoil");
    // Cut off with an ellipsis means the text is wider than its box.
    expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test("a set row shows its whole printing at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedWantList(page);
    await openV2(page, "/wantlist");

    const detail = page.getByRole("main").getByText(/^#223 · /);
    await expect(detail).toContainText("Special Illustration Rare · Holofoil");
    // Cut off with an ellipsis means the text is wider than its box.
    expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test("a ticked card that the Set filter hides stays picked", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    await page.getByRole("button", { name: "Shopping view" }).click();
    const main = page.getByRole("main");
    await expect(main.getByRole("checkbox")).toHaveCount(4);
    await page.getByLabel("Shopping budget (USD)").fill("350");
    const charizard = main.getByRole("checkbox", { name: /\$300\.00/ });
    await charizard.check();

    await main.getByLabel("Set").selectOption("sv3");
    await expect(main.getByRole("checkbox")).toHaveCount(1);
    await expect(page.getByTestId("shopping-total")).toHaveText("Picked: 1 card, $300.00");
    await expect(page.getByTestId("shopping-budget")).toHaveText("$50.00 left of $350.00");
    await expect(main.getByText("1 picked hidden by filters")).toBeVisible();

    await main.getByRole("button", { name: "Clear filters" }).click();
    await expect(main.getByText(/picked hidden by filters/)).toHaveCount(0);
    await expect(charizard).toBeChecked();
  });

  test("a chase target chosen on the set screen is what the Want list counts", async ({ page }) => {
    await seedBaseChase(page);
    await openV2(page, "/wantlist");
    const row = page.getByRole("link", { name: /Obsidian Flames.*To finish/ });
    await expect(row).toContainText("1 of 2 cards");
    await expect(row).toContainText("Base set · To finish: 1 missing, about $3.00");

    await page.goto(`/?v=2#${SV3_ROUTE}`);
    const base = page.getByRole("button", { name: "Base set" });
    const every = page.getByRole("button", { name: "Every card" });
    await expect(base).toHaveAttribute("aria-pressed", "true");
    expect((await every.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    const finish = page.getByTestId("finish-line");
    // The catalog mock holds only #125 (owned) and the secret #223 for this set.
    await expect(finish).toHaveText("Base set · Complete");
    await every.click();
    await expect(every).toHaveAttribute("aria-pressed", "true");
    await expect(finish).toHaveText("To finish: 1 printing missing, 1 priced, about $58.42");
    await page.reload();
    await expect(every).toHaveAttribute("aria-pressed", "true");

    await page.goto("/?v=2#/wantlist");
    await expect(row).toContainText("1 of 4 cards");
    await expect(row).toContainText("Every card · To finish: 3 missing, about $61.42, 1 unpriced");
  });

  test("a row opens the card", async ({ page }) => {
    await seedWantList(page);
    await openV2(page, "/wantlist");
    await page.getByRole("link", { name: /^Charizard ex, #223/ }).click();
    expect(page.url()).toContain("#/card/sv3-223");
  });

  test("the copied shopping list names a set that did not load", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await seedWantList(page);
    await seedFailures(page);
    await openV2(page, "/wantlist");
    await expect(page.getByRole("main")).toContainText("1 set could not be loaded");
    await page.getByRole("button", { name: "Shopping view" }).click();
    await page.getByRole("button", { name: "Copy shopping list" }).click();
    await expect(page.getByRole("button", { name: "Shopping list copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      "Not included: Obsidian Flames, 1 wanted card could not be loaded",
    );
  });
});

test.describe("want list @visual", () => {
  test("outside Shopping view with a rarity only a wanted card has", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await page.addInitScript(([key, value]) => localStorage.setItem(key as string, value as string), [
      "cardlens:v1:want-filters",
      JSON.stringify({ setId: null, rarities: ["Rare Holo VMAX"], sort: "set" }),
    ] as const);
    await openV2(page, "/wantlist");
    const main = page.getByRole("main");
    await expect(page.getByTestId("want-singles")).toHaveText("plus 1 wanted card · $12.50");
    await expect(page.getByTestId("want-headline")).not.toHaveText("Counting what is missing…");
    await expect(main).not.toContainText("still loading");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-single-rarity.png", { fullPage: true });
  });

  test("missing cards across started sets", async ({ page }) => {
    await seedWantList(page);
    await openV2(page, "/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(HEADLINE);
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist.png", { fullPage: true });
  });

  test("the shopping view with a budget and a ticked card", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(
      "To finish: 5 cards missing across 3 sets, 3 priced, about $378.42, 2 unpriced",
    );
    await page.getByRole("button", { name: "Shopping view" }).click();
    await page.getByLabel("Shopping budget (USD)").fill("350");
    await page.getByRole("checkbox").first().check();
    await expect(page.getByTestId("shopping-budget")).toHaveText("$50.00 left of $350.00");
    await expect(page.getByRole("button", { name: "Copy shopping list" })).toBeVisible();
    await page.getByLabel("Shopping budget (USD)").blur();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-shopping.png", { fullPage: true });
  });

  test("a set list that cannot be loaded", async ({ page }) => {
    await seedWantList(page);
    await openV2(page, "/wantlist", { sim: "fail" });
    await expect(page.getByRole("heading", { name: "Your sets could not be loaded" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-sets-failed.png", { fullPage: true });
  });

  test("the shopping view with a set and a wanted card that did not load", async ({ page }) => {
    await seedWantList(page);
    await seedFailures(page);
    await openV2(page, "/wantlist");
    await expect(page.getByRole("main")).toContainText("1 set could not be loaded");
    await page.getByRole("button", { name: "Shopping view" }).click();
    await expect(page.getByRole("checkbox").first()).toBeVisible();
    await expect(page.getByRole("main")).toContainText(
      "Not loaded, so missing from this list: Obsidian Flames, wanted card swsh3-999.",
    );
    await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-shopping-failed.png", { fullPage: true });
  });

  test("the shopping view with a saved set whose wanted card did not load", async ({ page }) => {
    await seedWantList(page);
    await seedFailedWantedSet(page);
    await openV2(page, "/wantlist");
    await page.getByRole("button", { name: "Shopping view" }).click();
    await expect(page.getByRole("main")).toContainText("wanted card swsh3-999.");
    await expect(page.getByRole("main")).toContainText("The wanted card from this set did not load.");
    await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-shopping-set-wanted-failed.png", { fullPage: true });
  });

  test("the shopping view with a ticked card whose set did not load on return", async ({ page }) => {
    // Ticks last until a reload, loaded data for 30 minutes: leave in-app and let it expire.
    await page.clock.install();
    await seedWantList(page);
    await openV2(page, "/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(HEADLINE);
    await page.getByRole("button", { name: "Shopping view" }).click();
    await page.getByLabel("Shopping budget (USD)").fill("350");
    await page.getByRole("checkbox", { name: /\$300\.00/ }).check();
    await expect(page.getByTestId("shopping-total")).toHaveText("Picked: 1 card, $300.00");
    await page.evaluate(() => {
      location.hash = "#/search";
    });
    await expect(page.getByTestId("shopping-total")).toHaveCount(0);
    await page.clock.fastForward("31:00");
    await page.evaluate(() => {
      for (const key of Object.keys(localStorage))
        if (key.includes("printings")) localStorage.removeItem(key);
    });
    await page.route("**/api/printings/base1*", (route) => route.fulfill({ status: 500, body: "" }));
    await page.route("https://api.tcgdex.net/**", (route) => route.abort());
    await page.evaluate(() => {
      location.hash = "#/wantlist";
    });
    // The retry of the failed request waits on the faked clock.
    await page.clock.runFor(5_000);
    await expect(page.getByRole("main")).toContainText("1 set could not be loaded");
    await expect(page.getByTestId("shopping-total")).toHaveText("Picked: 0 cards, $0.00");
    await expect(page.getByRole("main")).toContainText("1 pick not loaded, not in the total");
    await expect(page.getByTestId("shopping-budget")).toHaveText("at most $350.00 left of $350.00");
    await expect(page.getByRole("button", { name: "Copy shopping list" })).toBeVisible();
    await page.getByLabel("Shopping budget (USD)").blur();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => window.scrollTo(0, 0));
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-shopping-unloaded-pick.png", { fullPage: true });
  });

  test("the shopping view filtered to one set", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(
      "To finish: 5 cards missing across 3 sets, 3 priced, about $378.42, 2 unpriced",
    );
    await page.getByRole("main").getByLabel("Set").selectOption("base1");
    await page.getByRole("button", { name: "Shopping view" }).click();
    await expect(page.getByRole("button", { name: "Copy shopping list" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-shopping-set.png", { fullPage: true });
  });

  test("the shopping view with a ticked card hidden by the set filter", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(
      "To finish: 5 cards missing across 3 sets, 3 priced, about $378.42, 2 unpriced",
    );
    await page.getByRole("button", { name: "Shopping view" }).click();
    await page.getByLabel("Shopping budget (USD)").fill("350");
    await page.getByRole("checkbox").first().check();
    await expect(page.getByTestId("shopping-budget")).toHaveText("$50.00 left of $350.00");
    await page.getByRole("main").getByLabel("Set").selectOption("sv3");
    await expect(page.getByRole("main")).toContainText("$58.42 in all");
    await expect(page.getByRole("button", { name: "Copy shopping list" })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("1 picked hidden by filters");
    await page.getByLabel("Shopping budget (USD)").blur();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-shopping-hidden-pick.png", { fullPage: true });
  });

  test("only wanted cards, nothing collected", async ({ page }) => {
    await seedWantList(page);
    // Registered after seedWantList, so an empty collection wins.
    await page.addInitScript(
      ([collection, goals, value]) => {
        localStorage.setItem(collection as string, "[]");
        localStorage.setItem(goals as string, value as string);
      },
      [COLLECTION_KEY, GOALS_KEY, JSON.stringify({ v: 1, sets: [], cards: ["swsh3-20"] })] as const,
    );
    await openV2(page, "/wantlist");
    await expect(page.getByRole("main").locator('a[href="#/card/swsh3-20"]')).toContainText("$12.50");
    await expect(page.getByTestId("want-singles")).toHaveText("1 wanted card · $12.50");
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-only-wanted.png", { fullPage: true });
  });

  test("the shopping view after coming back from a card", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    const headline = "To finish: 5 cards missing across 3 sets, 3 priced, about $378.42, 2 unpriced";
    await expect(page.getByTestId("want-headline")).toHaveText(headline);
    await page.getByRole("button", { name: "Shopping view" }).click();
    await page.getByLabel("Shopping budget (USD)").fill("350");
    await page.getByRole("checkbox").first().check();
    await page
      .getByRole("main")
      .getByRole("link", { name: /Unpriced/ })
      .first()
      .click();
    await expect(page).toHaveURL(/#\/card\//);
    // Count, not visibility: while the card screen's chunk loads, Suspense only hides the Want list.
    await expect(page.getByTestId("want-headline")).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId("want-headline")).toHaveText(headline);
    await expect(page.getByTestId("shopping-budget")).toHaveText("$50.00 left of $350.00");
    await expect(page.getByRole("button", { name: "Copy shopping list" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => window.scrollTo(0, 0));
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-shopping-return.png", { fullPage: true });
  });

  test("the set screen of a chased set with a base run", async ({ page }) => {
    await seedBaseChase(page);
    await openV2(page, SV3_ROUTE);
    await expect(page.getByRole("button", { name: "Chasing this set" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("set-chase-scope.png");
  });

  test("a set chased as its base set", async ({ page }) => {
    await seedBaseChase(page);
    await openV2(page, "/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(
      "To finish: 2 cards missing across 2 sets, 2 priced, about $303.00",
    );
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-base-chase.png", { fullPage: true });
  });

  test("a chased set with no owned cards", async ({ page }) => {
    await seedWantList(page);
    await seedChased(page);
    await openV2(page, "/wantlist");
    await expect(page.getByTestId("want-headline")).toHaveText(
      "To finish: 5 cards missing across 3 sets, 3 priced, about $378.42, 2 unpriced",
    );
    await expect(page.getByTestId("want-singles")).toHaveText("plus 1 wanted card · $12.50");
    await expect(page.getByRole("link", { name: /Champion's Path/ })).toContainText("0 of 2 cards");
    await expect(page.getByRole("main").locator('a[href="#/card/swsh3-20"]')).toContainText("$12.50");
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("wantlist-chased.png", { fullPage: true });
  });
});
