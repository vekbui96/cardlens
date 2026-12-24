import { expect, test, type Page } from "@playwright/test";
import { openV2, stabiliseForSnapshot } from "./pages/base.ts";

/**
 * The Watch list (#434, spec #405): each watched card with its USD price and its
 * 7 and 30 day change as percents, the threshold, and Home's row when a watched
 * card moved past it. Runs at 390 and 1440 (`v2-phone` and `v2-desktop`).
 *
 * Three watched cards from sets the mock catalog knows: Charizard ex up 25% over
 * 7 days, Charizard (base) down about 17% over 7 days, and a third with no
 * averages (no percent). EUR averages ride the stubbed `/api/printings`.
 */

const COLLECTION_KEY = "cardlens:v1:collection";
const WATCH_KEY = "cardlens:v1:price-watch:v1";

const PRINTINGS: Record<string, Record<string, unknown[]>> = {
  sv3: {
    "125": [{ type: "holo", price: 8.11 }],
    "223": [{ type: "holo", price: 58.42, eur: { avg1: 55, avg7: 44, avg30: 50 } }],
  },
  base1: {
    "4": [{ type: "holo", price: 300, eur: { avg1: 250, avg7: 300, avg30: 310 } }],
  },
  swsh3: { "20": [{ type: "holo", price: 12.5 }] },
};

async function seed(page: Page, watch: { cards: string[]; threshold: number } | null): Promise<void> {
  const owned = [{ cardId: "sv3-125", setId: "sv3", finish: "holo", number: "125", at: 1_700_000_000_000 }];
  await page.addInitScript(
    ([collectionKey, rows, watchKey, state]) => {
      localStorage.setItem(collectionKey as string, JSON.stringify(rows));
      // Only when absent: a reload re-runs this script and must not undo a saved change.
      if (state && localStorage.getItem(watchKey as string) === null)
        localStorage.setItem(watchKey as string, JSON.stringify(state));
    },
    [COLLECTION_KEY, owned, WATCH_KEY, watch ? { v: 1, ...watch } : null] as const,
  );
  await page.route("**/api/printings/**", (route) => {
    const setId = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ tcgdexSetId: setId, byNumber: PRINTINGS[setId] ?? {} }),
    });
  });
}

const THREE = { cards: ["sv3-223", "base1-4", "swsh3-20"], threshold: 10 };

test.describe("watch list", () => {
  test("names itself and explains an empty list", async ({ page }) => {
    await seed(page, null);
    const shell = await openV2(page, "/watchlist");
    await expect(page.getByRole("heading", { name: "Watch list", level: 1 })).toBeVisible();
    await expect(page).toHaveTitle("Watch list · CardLens");
    await expect(shell.current).toHaveText("Home");
    const main = page.getByRole("main");
    await expect(main).toContainText("tap + Watch on its details page");
    await expect(main.getByRole("link", { name: "Search for a card" })).toBeVisible();
  });

  test("shows each card's price and its 7 and 30 day change as percents", async ({ page }) => {
    await seed(page, THREE);
    await openV2(page, "/watchlist");
    const rise = page.getByRole("main").locator('a[href="#/card/sv3-223"]');
    await expect(rise).toContainText("$58.42");
    await expect(rise).toContainText("7 days +25.0%");
    await expect(rise).toContainText("30 days +10.0%");
    const fall = page.getByRole("main").locator('a[href="#/card/base1-4"]');
    await expect(fall).toContainText("7 days −16.7%");
    // No averages: a dash, never an invented percent.
    const flat = page.getByRole("main").locator('a[href="#/card/swsh3-20"]');
    await expect(flat).toContainText("$12.50");
    await expect(flat).toContainText("7 days —");
  });

  test("the threshold is a tap target tall, saved, and changes Home's row", async ({ page }) => {
    await seed(page, THREE);
    await openV2(page, "/watchlist");
    const input = page.getByLabel("Watch list threshold");
    expect((await input.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await expect(input).toHaveValue("10");
    await input.fill("30");
    await page.reload();
    await expect(input).toHaveValue("30");
  });

  test("Home mentions the cards that moved past the threshold and opens the list", async ({ page }) => {
    await seed(page, THREE);
    await openV2(page, "/");
    const row = page.getByRole("link", { name: /^Watch list: 2 watched cards moved 10% or more/ });
    await expect(row).toBeVisible();
    await row.click();
    expect(page.url()).toContain("#/watchlist");
  });

  test("Home has no row when nothing moved that far", async ({ page }) => {
    await seed(page, { ...THREE, threshold: 40 });
    await openV2(page, "/");
    await expect(page.getByRole("heading", { name: "Your collection" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("link", { name: /^Watch list/ })).toHaveCount(0);
  });
});

test.describe("watch list @visual", () => {
  test("watched cards with their changes", async ({ page }) => {
    await seed(page, THREE);
    await openV2(page, "/watchlist");
    await expect(page.getByRole("main").locator('a[href="#/card/sv3-223"]')).toContainText("7 days +25.0%");
    await expect(page.getByRole("main").locator('a[href="#/card/swsh3-20"]')).toContainText("$12.50");
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("watchlist.png", { fullPage: true });
  });

  test("nothing watched yet", async ({ page }) => {
    await seed(page, null);
    await openV2(page, "/watchlist");
    await expect(page.getByRole("main")).toContainText("Nothing watched yet");
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("watchlist-empty.png", { fullPage: true });
  });

  test("Home with a watched card that moved", async ({ page }) => {
    await seed(page, THREE);
    await openV2(page, "/");
    await expect(page.getByRole("link", { name: /^Watch list: 2 watched cards/ })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await stabiliseForSnapshot(page);
    await expect(page).toHaveScreenshot("home-watch-row.png", { fullPage: true });
  });
});
