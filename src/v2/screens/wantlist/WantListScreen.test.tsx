import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { buildPrintingIndex } from "../../../models/printingIndex.ts";
import { chaseSet, EMPTY_GOALS, writeGoals } from "../../../storage/goals.ts";
import { WantListScreen } from "./WantListScreen.tsx";

const library = {
  ownedCountsBySet: { sv1: 1 } as Record<string, number>,
  ownedNumbersBySet: { sv1: ["1"] } as Record<string, string[]>,
};
const sets = [
  { id: "sv1", name: "Started Set" },
  { id: "sv2", name: "Chased Set" },
];
const printings: Record<string, ReturnType<typeof buildPrintingIndex>> = {
  sv1: buildPrintingIndex({ "1": [{ type: "normal", price: 1 }], "2": [{ type: "normal", price: 10 }] }),
  sv2: buildPrintingIndex({ "1": [{ type: "normal", price: 30 }], "2": [{ type: "normal" }] }),
};

vi.mock("../../../app/LibraryProvider.tsx", () => ({ useLibrary: () => library }));
vi.mock("../../../hooks/useSets.ts", () => ({ useSets: () => ({ data: sets }) }));
// Stable, as the real hook's data is: a new array each render would never settle.
const noCards: never[] = [];
vi.mock("../../../hooks/useSetView.ts", () => ({
  useSetView: (setId: string) => ({
    cards: noCards,
    allCards: noCards,
    printings: printings[setId],
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("../../../hooks/useSetPrintings.ts", () => ({
  useSetPrintings: () => ({ isFetching: false, isError: false, refetch: vi.fn() }),
}));

describe("WantListScreen goals", () => {
  beforeEach(() => localStorage.clear());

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

  it("explains goals and links to Collection when nothing is chased", () => {
    render(<WantListScreen />);
    expect(screen.getByText(/Chase a set to keep it on your want list/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Collection" }).getAttribute("href")).toBe("#/collection");
    expect(screen.queryByRole("heading", { name: "Chased Set" })).toBeNull();
  });
});
