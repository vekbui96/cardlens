import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CatalogProvider, RepositoriesProvider } from "../../../app/contexts.tsx";
import { NavigationProvider, useNavigation } from "../../../app/NavigationProvider.tsx";
import { LibraryProvider, useLibrary } from "../../../app/LibraryProvider.tsx";
import { MockPokemonProvider } from "../../../integrations/pokemon/index.ts";
import { Repositories } from "../../../storage/repositories.ts";
import { CardDetailsScreen } from "./CardDetailsScreen.tsx";
import { rememberBrowseList } from "./browseList.ts";

/**
 * `sv3-223` — Charizard ex, Obsidian Flames 223. Its pricing payload carries a
 * holofoil market of $58.42 and nothing else, which is exactly the shape the
 * two-oracle price lookup exists for.
 */
const CARD_ID = "sv3-223";

/**
 * Three printings with three different price provenances, on purpose:
 *
 * - `normal` — priced by TCGdex.
 * - `holo` — no TCGdex price; falls back to the catalog's holofoil market.
 * - `reverse:pokeball` — priced by neither. Pattern foils are absent from
 *   pokemontcg.io entirely, and a patterned reverse must never borrow a plain
 *   reverse's price across a stamp, so this one is genuinely unknown.
 */
const PRINTINGS = {
  tcgdexSetId: "sv03",
  byNumber: {
    "223": [{ type: "normal", price: 1.5 }, { type: "holo" }, { type: "reverse", foil: "pokeball" }],
  },
};

/** `<collection>` as the rest of the app sees it, rendered beside the screen. */
function CollectionProbe() {
  const { collection } = useLibrary();
  return <output data-testid="collection">{JSON.stringify(collection)}</output>;
}

function harness(repos = new Repositories(), urlBacked = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <RepositoriesProvider value={repos}>
          <CatalogProvider base={new MockPokemonProvider()}>
            <NavigationProvider urlBacked={urlBacked}>
              <LibraryProvider>{children}</LibraryProvider>
            </NavigationProvider>
          </CatalogProvider>
        </RepositoriesProvider>
      </QueryClientProvider>
    );
  };
}

/**
 * `/api/printings/:setId` is real HTTP even under the mock catalog — it is our
 * own server, not pokemontcg.io — so it is stubbed here rather than mocked away,
 * which is what lets the failure test exercise the actual retry path.
 */
function stubPrintings(options: { failFirst?: number; onlyUnpriced?: boolean } = {}) {
  const payload = options.onlyUnpriced
    ? { tcgdexSetId: "sv03", byNumber: { "223": [{ type: "reverse", foil: "pokeball" }] } }
    : PRINTINGS;
  let calls = 0;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    // The direct-to-TCGdex fallback `loadPrintings` takes when our server is
    // unreachable. Failing it too is what makes a failure actually fail.
    if (!url.includes("/api/printings/")) throw new TypeError("offline");
    calls += 1;
    if (calls <= (options.failFirst ?? 0)) throw new TypeError("network");
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls: () => calls };
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("every printing, each markable on its own", () => {
  it("shows one row per printing with its own price, and Unpriced where there is none", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    expect(await screen.findByRole("heading", { name: "Charizard ex", level: 1 })).toBeInTheDocument();

    const normal = await screen.findByRole("button", { name: /^Normal/ });
    expect(normal).toHaveAccessibleName(/\$1\.50/);

    // No TCGdex price for the holo, so the catalog's own market price answers.
    expect(screen.getByRole("button", { name: /^Holofoil/ })).toHaveAccessibleName(/\$58\.42/);

    // Priced by neither source. A blank here would read as loading forever and
    // $0.00 would read as free, so it says so in words.
    const pokeball = screen.getByRole("button", { name: /Poké Ball Reverse/ });
    expect(pokeball).toHaveAccessibleName(/Unpriced/);
    expect(pokeball).not.toHaveAccessibleName(/\$0\.00/);
  });

  it("states the set, the collector number and the printed denominator", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    await screen.findByRole("heading", { name: "Charizard ex", level: 1 });
    expect(screen.getByText(/Obsidian Flames/)).toBeInTheDocument();
    // 223 is past the printed 197 — a secret, and the denominator is what says so.
    expect(await screen.findByText("223/197")).toBeInTheDocument();
    expect(screen.getByText("Special Illustration Rare")).toBeInTheDocument();
  });

  it("marks one printing without touching the others", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const normal = await screen.findByRole("button", { name: /^Normal/ });
    expect(normal).toHaveAccessibleName(/Not owned/);

    await userEvent.click(normal);

    // `Card` only emits aria-pressed once selected, so the WORD is what carries
    // the off state — which is what the no-colour-alone rule wanted anyway.
    expect(await screen.findByRole("button", { name: /^Normal Owned/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Holofoil/ })).toHaveAccessibleName(/Not owned/);
  });
});

describe("an owned card and the Want list", () => {
  const NOTE = "Owned cards are not listed under Wanted";

  it("says so while any finish is owned, and not otherwise", async () => {
    localStorage.clear();
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const normal = await screen.findByRole("button", { name: /^Normal/ });
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();

    await userEvent.click(normal);
    expect(await screen.findByText(NOTE)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^Normal Owned/ }));
    await waitFor(() => expect(screen.queryByText(NOTE)).not.toBeInTheDocument());
  });
});

describe("one tap, with feedback", () => {
  it("confirms a mark and an unmark in words", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    await userEvent.click(await screen.findByRole("button", { name: /^Normal/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("Marked as owned: Normal.");

    await userEvent.click(screen.getByRole("button", { name: /^Normal Owned/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("Unmarked: Normal.");
  });

  it("keeps the confirmation live region in the accessibility tree before any mark", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const normal = await screen.findByRole("button", { name: /^Normal/ });
    const region = screen.getByTestId("mark-confirmation");
    expect(region).toHaveAttribute("role", "status");
    expect(region).toBeEmptyDOMElement();

    await userEvent.click(normal);
    expect(await screen.findByRole("status")).toHaveTextContent("Marked as owned");

    const css = readFileSync("src/v2/screens/details/CardDetailsScreen.module.css", "utf8");
    const rule = /\.confirm:empty\s*\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).not.toMatch(/display:\s*none/);
  });

  it("puts the confirmation above the printing rows, next to the Printings header", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const normal = await screen.findByRole("button", { name: /^Normal/ });
    await userEvent.click(normal);
    const status = await screen.findByRole("status");
    const section = screen.getByTestId("printings-section");
    expect(section).toContainElement(status);
    expect(status.compareDocumentPosition(screen.getByRole("button", { name: /^Normal/ }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("shows an add affordance on every printing row and an icon on the confirmation", async () => {
    stubPrintings();
    const { container } = render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const normal = await screen.findByRole("button", { name: /^Normal/ });
    const rows = screen.getAllByRole("button", { name: /Not owned/ });
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) {
      expect(row.querySelector('[data-affordance="printing-affordance"][aria-hidden="true"]')).not.toBeNull();
    }

    await userEvent.click(normal);
    const status = await screen.findByRole("status");
    expect(status.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(
      container.querySelector('[data-affordance="printing-affordance"][data-owned="true"]'),
    ).not.toBeNull();
  });

  it("leaves the row unmarked and says so when the save fails", async () => {
    stubPrintings();
    const repos = new Repositories();
    vi.spyOn(repos, "toggleOwned").mockImplementation(() => {
      throw new Error("quota");
    });
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness(repos) });

    await userEvent.click(await screen.findByRole("button", { name: /^Normal/ }));

    expect(await screen.findByText(/could not be saved/i)).toBeInTheDocument();
    expect(screen.queryByText("Marked as owned: Normal.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Normal Not owned/ })).toBeInTheDocument();
  });
});

describe("the details hierarchy", () => {
  it("puts the art first, then one price line, then the printings", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const title = await screen.findByRole("heading", { name: "Charizard ex", level: 1 });
    const line = await screen.findByTestId("price-line");
    await waitFor(() => expect(line).toHaveTextContent("$1.50"));
    const printings = screen.getByRole("heading", { name: "Printings" });
    expect(title.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(printings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names the printing the headline price belongs to", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const line = await screen.findByTestId("price-line");
    await waitFor(() => expect(line).toHaveTextContent("Market price · Normal$1.50"));
  });

  it("prefers the priced printing the collector owns", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    await userEvent.click(await screen.findByRole("button", { name: /^Holofoil/ }));
    const line = await screen.findByTestId("price-line");
    await waitFor(() => expect(line).toHaveTextContent("Market price · Holofoil$58.42"));
  });

  it("skips an owned printing that has no price", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    await userEvent.click(await screen.findByRole("button", { name: /Poké Ball Reverse/ }));
    const line = await screen.findByTestId("price-line");
    await waitFor(() => expect(line).toHaveTextContent("Market price · Normal$1.50"));
  });

  it("says Unpriced on the price line when no printing has a price", async () => {
    stubPrintings({ onlyUnpriced: true });
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const line = await screen.findByTestId("price-line");
    await waitFor(() => expect(line).toHaveTextContent("Unpriced"));
    expect(line).not.toHaveTextContent("$0.00");
  });

  it("names the card in the tab title", async () => {
    stubPrintings();
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    await screen.findByRole("heading", { name: "Charizard ex", level: 1 });
    await waitFor(() => expect(document.title).toBe("Charizard ex · CardLens"));
  });
});

describe("marking is shared state", () => {
  it("reaches every other screen with no reload, carrying the set and number", async () => {
    // The set screen reads the same `collection` array out of the same provider,
    // so this probe standing in for it is the actual mechanism, not a proxy for
    // one. The setId and number are what let that screen place the row.
    stubPrintings();
    render(
      <>
        <CardDetailsScreen cardId={CARD_ID} />
        <CollectionProbe />
      </>,
      { wrapper: harness() },
    );

    await userEvent.click(await screen.findByRole("button", { name: /^Normal/ }));

    const probe = screen.getByTestId("collection");
    expect(JSON.parse(probe.textContent ?? "[]")).toEqual([
      expect.objectContaining({ id: CARD_ID, setId: "sv3", number: "223", finishes: ["normal"] }),
    ]);
  });
});

describe("a flaky printing list", () => {
  it("offers a retry that works, and does not blame the card", async () => {
    // Two failures: the hook retries once by itself, so the error state only
    // shows when a real burst is under way.
    const stub = stubPrintings({ failFirst: 2 });
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    expect(
      await screen.findByText(/printing list could not be reached/i, {}, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/nothing here is wrong with the card/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: /Poké Ball Reverse/ })).toBeInTheDocument();
    expect(screen.queryByText(/printing list could not be reached/i)).not.toBeInTheDocument();
    expect(stub.calls()).toBe(3);
  });

  it("keeps the notice up through a retry that fails again, and re-announces it", async () => {
    // Initial try + the hook's own retry, then Try again + its retry.
    const stub = stubPrintings({ failFirst: 4 });
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    const retry = await screen.findByRole("button", { name: "Try again" }, { timeout: 3000 });
    const first = screen.getByRole("alert");
    await userEvent.click(retry);

    await waitFor(() => expect(stub.calls()).toBe(4));
    expect(await screen.findByRole("button", { name: "Try again" })).toBe(retry);
    expect(retry).toHaveFocus();
    const second = screen.getByRole("alert");
    expect(second).not.toBe(first);
    expect(second).toHaveTextContent(/printing list could not be reached/i);
    expect(screen.queryByText("Loading printings")).not.toBeInTheDocument();
  });

  it("falls back to the printings pricing implies, and warns that patterns are missing", async () => {
    stubPrintings({ failFirst: Number.MAX_SAFE_INTEGER });
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    // The card's own payload vouches for a holofoil, so there is still something
    // to mark — but it cannot know about the Poké Ball reverse.
    expect(await screen.findByRole("button", { name: /^Holofoil/ }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/never reports pattern foils/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Poké Ball Reverse/ })).not.toBeInTheDocument();
  });
});

/** The card the navigation names, as the router would render it. */
function Routed({ initial }: { initial: string }) {
  const { screen: current } = useNavigation();
  const cardId = current.name === "details" ? current.cardId : initial;
  return (
    <>
      <output data-testid="route">{cardId}</output>
      <CardDetailsScreen cardId={cardId} />
    </>
  );
}

describe("next and previous card", () => {
  it("steps through the list the card was opened from, and stops at its ends", async () => {
    stubPrintings();
    rememberBrowseList("Search results", [{ cardId: "sv3-125" }, { cardId: CARD_ID }]);
    // The router must really be on card details: any other screen ends the list.
    window.location.hash = `#/card/${CARD_ID}`;
    render(<Routed initial={CARD_ID} />, { wrapper: harness(new Repositories(), true) });

    expect(await screen.findByText(/2 of 2 · Search results/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next card" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Previous card" }));

    await waitFor(() => expect(screen.getByTestId("route")).toHaveTextContent("sv3-125"));
    expect(await screen.findByText(/1 of 2 · Search results/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous card" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next card" })).toBeEnabled();
  });

  it("steps on a sideways swipe over the page, but not one that starts in a scrollable region", async () => {
    stubPrintings();
    rememberBrowseList("Search results", [{ cardId: "sv3-125" }, { cardId: CARD_ID }]);
    window.location.hash = `#/card/${CARD_ID}`;
    render(<Routed initial={CARD_ID} />, { wrapper: harness(new Repositories(), true) });
    await screen.findByText(/2 of 2 · Search results/);

    const scroller = document.createElement("div");
    scroller.style.overflowX = "auto";
    const inner = document.createElement("span");
    scroller.appendChild(inner);
    screen.getByRole("navigation", { name: "Step through this list" }).parentElement!.appendChild(scroller);

    // Finger moves right = previous card.
    fireEvent.touchStart(inner, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(inner, { changedTouches: [{ clientX: 220, clientY: 100 }] });
    expect(screen.getByTestId("route")).toHaveTextContent(CARD_ID);

    const page = screen.getByText(/2 of 2 · Search results/);
    fireEvent.touchStart(page, { touches: [{ clientX: 100, clientY: 100 }] });
    fireEvent.touchEnd(page, { changedTouches: [{ clientX: 220, clientY: 100 }] });
    await waitFor(() => expect(screen.getByTestId("route")).toHaveTextContent("sv3-125"));
  });

  it("draws no controls for a card opened from outside a list", async () => {
    stubPrintings();
    rememberBrowseList("Search results", [{ cardId: "sv3-125" }, { cardId: "sv3-1" }]);
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness() });

    await screen.findByRole("heading", { name: "Charizard ex", level: 1 });
    expect(screen.queryByRole("button", { name: "Next card" })).not.toBeInTheDocument();
  });
});

describe("a price this device kept from weeks ago", () => {
  /** The server's copy says $1.68; the first answer is the browser's old $1.50. */
  function stubOldThenCurrent(refresh: "current" | "fails") {
    const modes: (RequestCache | undefined)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const json = (body: unknown) =>
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        if (url.includes("/api/value-history/watch"))
          return json({
            version: 1,
            currency: "USD",
            watched: [CARD_ID],
            cards: {
              [CARD_ID]: [
                { day: "2026-12-01", prices: { normal: 1.6 }, at: 1 },
                { day: "2026-12-02", prices: { normal: 1.68 }, at: 2 },
              ],
            },
          });
        if (!url.includes("/api/printings/")) throw new TypeError("offline");
        modes.push(init?.cache);
        if (init?.cache !== "no-cache") return json(PRINTINGS);
        if (refresh === "fails") throw new TypeError("network");
        return json({ ...PRINTINGS, byNumber: { "223": [{ type: "normal", price: 1.68 }] } });
      }),
    );
    return modes;
  }

  async function openWatched() {
    localStorage.clear();
    const repos = new Repositories();
    repos.setSyncSettings({ token: "test" });
    render(<CardDetailsScreen cardId={CARD_ID} />, { wrapper: harness(repos) });
    await userEvent.click(await screen.findByRole("button", { name: "+ Watch" }));
    await screen.findByText(/Last recorded/);
  }

  afterEach(() => localStorage.clear());

  it("is replaced by the server's when the recorded price disagrees", async () => {
    const modes = stubOldThenCurrent("current");
    await openWatched();
    await waitFor(() => expect(screen.getByTestId("price-line")).toHaveTextContent("$1.68"));
    expect(screen.getByText(/Last recorded/)).toHaveTextContent("$1.68 on Dec 2 · Normal");
    // Asked once, past the browser's cache.
    expect(modes.filter((m) => m === "no-cache")).toHaveLength(1);
  });

  it("stays on screen when the server cannot be asked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const modes = stubOldThenCurrent("fails");
    await openWatched();
    await waitFor(() => expect(modes).toContain("no-cache"));
    expect(screen.getByTestId("price-line")).toHaveTextContent("$1.50");
    expect(screen.getByText(/can differ from the market price above/)).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});
