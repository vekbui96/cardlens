import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { buildPrintingIndex } from "../../../models/printingIndex.ts";
import { chaseSet, EMPTY_GOALS, writeGoals } from "../../../storage/goals.ts";
import { resetShoppingMemory } from "./shoppingMemory.ts";
import { storeWantFilters } from "./wantFilters.ts";
import { WantListScreen } from "./WantListScreen.tsx";

const library = {
  ownedCountsBySet: { sv1: 1 } as Record<string, number>,
  ownedNumbersBySet: { sv1: ["1"] } as Record<string, string[]>,
};
const sets = [
  { id: "sv1", name: "Started Set" },
  { id: "sv2", name: "Chased Set" },
  // Only listed when a test chases it: one base card and one secret rare.
  { id: "sv3", name: "Secret Set", total: 2, printedTotal: 1 },
];
const printings: Record<string, ReturnType<typeof buildPrintingIndex>> = {
  sv1: buildPrintingIndex({ "1": [{ type: "normal", price: 1 }], "2": [{ type: "normal", price: 10 }] }),
  sv2: buildPrintingIndex({ "1": [{ type: "normal", price: 30 }], "2": [{ type: "normal" }] }),
  sv3: buildPrintingIndex({ "1": [{ type: "normal", price: 5 }], "2": [{ type: "holo", price: 40 }] }),
  sv9: buildPrintingIndex({
    "7": [
      { type: "holo", price: 45 },
      { type: "normal", price: 12.5 },
    ],
    "8": [{ type: "normal" }],
  }),
};

vi.mock("../../../app/LibraryProvider.tsx", () => ({
  useLibrary: () => ({ ...library, ownedFinishes: (id: string) => (id === "sv1-1" ? ["normal"] : []) }),
}));
const wantedCards: Record<string, { name: string; setName: string; collectorNumber: string }> = {
  "sv9-7": { name: "Chase Card", setName: "Unowned Set", collectorNumber: "7" },
  "sv9-8": { name: "Mystery Card", setName: "Unowned Set", collectorNumber: "8" },
  "sv2-1": { name: "Twice Listed", setName: "Chased Set", collectorNumber: "1" },
};
/** What is failing in a test; every retry is counted. */
const failing = { sets: false, set: "", card: "" };
const retried = { sets: vi.fn(), set: vi.fn(), card: vi.fn() };
vi.mock("../../../hooks/useCardDetails.ts", () => ({
  useCardDetails: (id: string) => ({
    data: wantedCards[id] && failing.card !== id ? { id, ...wantedCards[id] } : undefined,
    isLoading: false,
    isError: failing.card === id,
    refetch: retried.card,
  }),
}));
vi.mock("../../../hooks/useSets.ts", () => ({
  useSets: () =>
    failing.sets
      ? { data: undefined, isError: true, isFetching: false, errorUpdateCount: 1, refetch: retried.sets }
      : { data: sets },
}));
// Stable, as the real hook's data is: a new array each render would never settle.
const noCards: never[] = [];
vi.mock("../../../hooks/useSetView.ts", () => ({
  useSetView: (setId: string) => ({
    cards: noCards,
    allCards: noCards,
    printings: printings[setId],
    isLoading: false,
    isError: failing.set === setId,
    refetch: failing.set === setId ? retried.set : vi.fn(),
  }),
}));
vi.mock("../../../hooks/useSetPrintings.ts", () => ({
  useSetPrintings: (setId: string) => ({
    index: printings[setId] ?? null,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

// Shopping view is held for as long as the page is open; each test starts as a fresh page.
beforeEach(resetShoppingMemory);

describe("WantListScreen failed loads", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(failing, { sets: false, set: "", card: "" });
    vi.clearAllMocks();
  });
  afterAll(() => Object.assign(failing, { sets: false, set: "", card: "" }));

  it("offers a retry when the set list cannot be loaded", () => {
    failing.sets = true;
    render(<WantListScreen />);
    expect(screen.getByRole("heading", { name: "Your sets could not be loaded" })).toBeTruthy();
    expect(screen.queryByText("Loading your sets…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retried.sets).toHaveBeenCalledTimes(1);
  });

  it("names what did not load in Shopping view and retries it there", () => {
    writeGoals({ ...chaseSet(EMPTY_GOALS, "sv2"), cards: ["sv9-7"] });
    Object.assign(failing, { set: "sv2", card: "sv9-7" });
    render(<WantListScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    const notice = screen.getByText(/so missing from this list/);
    expect(notice).toHaveTextContent("Chased Set, wanted card sv9-7");
    // The hidden sections keep their own notices; the shopping one is the only one on screen.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retried.set).toHaveBeenCalledTimes(1);
    expect(retried.card).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Shopping budget (USD)")).toBeTruthy();
  });

  it("names a set that failed in the copied shopping list", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    writeGoals(chaseSet(EMPTY_GOALS, "sv2"));
    failing.set = "sv2";
    render(<WantListScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy shopping list" }));
    await screen.findByRole("button", { name: "Shopping list copied" });
    expect(writeText.mock.calls[0]?.[0]).toMatch(/Not included: Chased Set could not be loaded$/);
  });

  it("says a tick is not in the total when its set did not load on return", () => {
    writeGoals(chaseSet(EMPTY_GOALS, "sv2"));
    const first = render(<WantListScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    fireEvent.change(screen.getByLabelText("Shopping budget (USD)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /\$30\.00/ }));
    expect(screen.queryByText(/not loaded, not in the total/)).toBeNull();
    first.unmount();

    failing.set = "sv2";
    render(<WantListScreen />);
    expect(screen.getByText("1 pick not loaded, not in the total")).toBeTruthy();
    expect(screen.getByTestId("shopping-budget")).toHaveTextContent("at most $100.00 left of $100.00");
  });

  it("keeps Copy shopping list when the set list fails, and says the sets are missing", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    writeGoals({ ...EMPTY_GOALS, cards: ["sv9-7"] });
    failing.sets = true;
    render(<WantListScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy shopping list" }));
    await screen.findByRole("button", { name: "Shopping list copied" });
    expect(writeText.mock.calls[0]?.[0]).toMatch(/Not included: your sets could not be loaded$/);
    expect(screen.queryByRole("heading", { name: "Nothing to shop for" })).toBeNull();
  });
});

describe("WantListScreen saved set known only from one wanted card", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.assign(failing, { sets: false, set: "", card: "" });
  });
  afterAll(() => Object.assign(failing, { sets: false, set: "", card: "" }));

  function openShopping(cardId: string) {
    writeGoals({ ...EMPTY_GOALS, cards: [cardId] });
    storeWantFilters({ setId: "sv9", rarities: [], sort: "set" });
    const view = render(<WantListScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    return view;
  }
  const setMenu = () => screen.getByLabelText<HTMLSelectElement>("Set");

  function expectOnlyThatSet(line: string) {
    expect(setMenu().value).toBe("sv9");
    // The catalog has no name for it here, so the id names it.
    expect(setMenu().selectedOptions[0]?.textContent).toBe("sv9");
    expect(screen.getByRole("option", { name: "All sets" })).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy shopping list" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Nothing to shop for" })).toBeNull();
    expect(screen.getByText(line)).toBeTruthy();
  }

  it("keeps the filter when the card did not load, and shows it once it does", () => {
    failing.card = "sv9-7";
    const view = openShopping("sv9-7");
    expectOnlyThatSet("The wanted card from this set did not load.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();

    failing.card = "";
    view.rerender(<WantListScreen />);
    expect(setMenu().value).toBe("sv9");
    expect(screen.getByRole("checkbox", { name: /Chase Card/ })).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.queryByText(/wanted card from this set/)).toBeNull();
  });

  it("keeps the filter while the card is still loading", () => {
    openShopping("sv9-99");
    expectOnlyThatSet("Still loading the wanted card from this set.");
  });

  it.each([
    ["failed", "sv9-7"],
    ["loading", "sv9-99"],
  ])("with no listed set, filters nothing while the saved set's card is %s", (_, cardId) => {
    const owned = library.ownedCountsBySet;
    library.ownedCountsBySet = {};
    try {
      failing.card = "sv9-7";
      writeGoals({ ...EMPTY_GOALS, cards: [cardId, "sv2-1"] });
      storeWantFilters({ setId: "sv9", rarities: [], sort: "set" });
      render(<WantListScreen />);
      fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
      // No Set menu, so nothing is picked: every wanted card is listed and there is no "this set".
      expect(screen.queryByLabelText("Set")).toBeNull();
      expect(screen.getByRole("checkbox", { name: /Twice Listed/ })).toBeTruthy();
      expect(screen.queryByText(/wanted card from this set/)).toBeNull();
    } finally {
      library.ownedCountsBySet = owned;
    }
  });

  it("falls back to All sets when no wanted card is from the saved set", () => {
    openShopping("sv2-1");
    expect(setMenu().value).toBe("");
    expect(screen.getByRole("checkbox", { name: /\$10\.00/ })).toBeTruthy();
    expect(screen.queryByText(/wanted card from this set/)).toBeNull();
  });
});

describe("WantListScreen goals", () => {
  beforeEach(() => localStorage.clear());

  it("is still in Shopping view when the screen is left and opened again", () => {
    writeGoals(chaseSet(EMPTY_GOALS, "sv2"));
    const first = render(<WantListScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    first.unmount();

    render(<WantListScreen />);
    expect(screen.getByRole("button", { name: "Shopping view" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Shopping budget (USD)")).toBeTruthy();
  });

  it("lists a chased set with no owned cards, with progress, cost and share", () => {
    writeGoals(chaseSet(EMPTY_GOALS, "sv2"));
    render(<WantListScreen />);
    const row = screen.getByRole("link", { name: /Chased Set/ });
    expect(row).toHaveTextContent("0 of 2 cards");
    expect(row).toHaveTextContent("To finish: 2 missing, about $30.00, 1 unpriced · 75% of the total");
    expect(screen.getByTestId("want-headline")).toHaveTextContent(
      "To finish: 3 cards missing across 2 sets, 2 priced, about $40.00, 1 unpriced",
    );
    expect(screen.queryByText(/Chase a set to keep it/)).toBeNull();
  });

  it("counts only the base run for a base-set chase, and every card for the other target", () => {
    writeGoals({ ...chaseSet(EMPTY_GOALS, "sv3"), cards: ["sv3-2"] });
    wantedCards["sv3-2"] = { name: "Secret Single", setName: "Secret Set", collectorNumber: "2" };
    const base = render(<WantListScreen />);
    const row = () => screen.getByRole("link", { name: /Secret Set.*To finish/ });
    expect(row()).toHaveTextContent("0 of 1 cards");
    expect(row()).toHaveTextContent("Base set · To finish: 1 missing, about $5.00");
    // The wanted secret rare is outside the chase, so it stays a single wanted card.
    expect(screen.getByTestId("want-singles")).toHaveTextContent("1 wanted card");
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    expect(screen.getByRole("checkbox", { name: /Secret Single/ })).toBeTruthy();
    base.unmount();
    resetShoppingMemory();

    writeGoals(chaseSet(EMPTY_GOALS, "sv3", "every"));
    render(<WantListScreen />);
    expect(row()).toHaveTextContent("0 of 2 cards");
    expect(row()).toHaveTextContent("Every card · To finish: 2 missing, about $45.00");
    delete wantedCards["sv3-2"];
  });

  it("lists wanted cards from unowned sets with a price or Unpriced, leaving owned ones out", () => {
    writeGoals({ ...EMPTY_GOALS, cards: ["sv9-7", "sv9-8", "sv1-1"] });
    render(<WantListScreen />);
    expect(screen.getByRole("heading", { name: "Wanted cards" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Chase Card.*\$12\.50/ }).getAttribute("href")).toBe(
      "#/card/sv9-7",
    );
    expect(screen.getByRole("link", { name: /Mystery Card.*Unpriced/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /sv1-1/ })).toBeNull();
    expect(screen.getByText("2 wanted")).toBeTruthy();
  });

  it("shops missing and wanted cards together, most expensive first", () => {
    writeGoals({ ...chaseSet(EMPTY_GOALS, "sv2"), cards: ["sv9-7", "sv9-8", "sv2-1"] });
    render(<WantListScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Shopping view" }));
    const names = screen.getAllByRole("checkbox").map((box) => box.closest("label")?.textContent ?? "");
    expect(names).toHaveLength(3);
    expect(names[0]).toContain("$30.00");
    expect(names[1]).toContain("Chase Card");
    expect(names[2]).toContain("$10.00");
    expect(screen.getByText("2 not in the total")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy shopping list" })).toBeTruthy();
  });

  it("adds the single wanted cards under the set headline, a card also missing from a set counted once", () => {
    writeGoals({ ...chaseSet(EMPTY_GOALS, "sv2"), cards: ["sv9-7", "sv9-8", "sv2-1"] });
    render(<WantListScreen />);
    expect(screen.getByTestId("want-singles")).toHaveTextContent("plus 2 wanted cards · $12.50 · 1 unpriced");
  });

  it("counts the wanted cards in the header when no set is listed", () => {
    const owned = library.ownedCountsBySet;
    library.ownedCountsBySet = {};
    writeGoals({ ...EMPTY_GOALS, cards: ["sv9-7", "sv9-8"] });
    render(<WantListScreen />);
    library.ownedCountsBySet = owned;
    expect(screen.getByTestId("want-singles")).toHaveTextContent("2 wanted cards · $12.50 · 1 unpriced");
    expect(screen.queryByText(/Nothing collected yet/)).toBeNull();
  });

  it("shows no wanted panel when nothing is wanted", () => {
    render(<WantListScreen />);
    expect(screen.queryByRole("heading", { name: "Wanted cards" })).toBeNull();
  });

  it("explains goals and links to Collection when nothing is chased", () => {
    render(<WantListScreen />);
    expect(screen.getByText(/Chase a set to keep it on your want list/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Collection" }).getAttribute("href")).toBe("#/collection");
    expect(screen.queryByRole("heading", { name: "Chased Set" })).toBeNull();
  });
});
