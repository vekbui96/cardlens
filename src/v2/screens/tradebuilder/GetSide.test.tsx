import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CatalogProvider } from "../../../app/contexts.tsx";
import type { PokemonCardDetails, PokemonCardSummary } from "../../../models/cards.ts";
import { MockPokemonProvider } from "../../../integrations/pokemon/index.ts";
import { writeGoals } from "../../../storage/goals.ts";
import { GetSide } from "./GetSide.tsx";

const card = (id: string, name: string, marketPrice?: number): PokemonCardSummary => ({
  id,
  name,
  setName: "Obsidian Flames",
  setCode: "sv3",
  collectorNumber: "125",
  ...(marketPrice !== undefined ? { marketPrice } : {}),
});

const CARDS = [card("a", "Charizard ex", 4.5), card("b", "Charmander")];

function wrap(getCard?: (id: string) => Promise<PokemonCardDetails>) {
  const catalog = new MockPokemonProvider({});
  catalog.searchCards = vi.fn(async () => CARDS);
  if (getCard) catalog.getCard = vi.fn(getCard);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <CatalogProvider base={catalog}>{children}</CatalogProvider>
      </QueryClientProvider>
    );
  };
}

async function find(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Add a card you would get"), "char{Enter}");
}

describe("the get side", () => {
  it("starts with an explanation and a search field", () => {
    render(<GetSide />, { wrapper: wrap() });
    expect(screen.getByTestId("get-empty")).toHaveTextContent(/cards you would get/);
    expect(screen.getByLabelText("Add a card you would get")).toBeInTheDocument();
    expect(screen.queryByTestId("get-total")).not.toBeInTheDocument();
  });

  it("adds a card, changes the quantity and removes it", async () => {
    const user = userEvent.setup();
    const onTotal = vi.fn();
    render(<GetSide onTotal={onTotal} />, { wrapper: wrap() });
    await find(user);
    await user.click(await screen.findByRole("button", { name: /^Get Charizard ex/ }));
    expect(screen.getByTestId("get-total")).toHaveTextContent("1 card · $4.50");
    await user.click(screen.getByRole("button", { name: "More Charizard ex" }));
    expect(screen.getByTestId("get-total")).toHaveTextContent("2 cards · $9.00");
    expect(screen.getByRole("button", { name: "Fewer Charizard ex" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Fewer Charizard ex" }));
    expect(screen.getByRole("button", { name: "Fewer Charizard ex" })).toBeDisabled();
    expect(onTotal).toHaveBeenLastCalledWith({ total: 4.5, cards: 1, unpriced: 0 });
    await user.click(screen.getByRole("button", { name: /^Remove Charizard ex/ }));
    expect(screen.getByTestId("get-empty")).toBeInTheDocument();
  });

  it("shows Unpriced and leaves the card out of the total", async () => {
    const user = userEvent.setup();
    render(<GetSide />, { wrapper: wrap() });
    await find(user);
    await user.click(await screen.findByRole("button", { name: /^Get Charmander/ }));
    expect(screen.getByTestId("get-list")).toHaveTextContent("Unpriced");
    expect(screen.getByTestId("get-total")).toHaveTextContent("1 card · No price yet · 1 unpriced");
  });
});

describe("the get side's want list", () => {
  beforeEach(() => localStorage.clear());

  const WANTED: Record<string, PokemonCardSummary> = {
    "sv3-1": card("sv3-1", "Pidgeot ex", 7),
    "sv3-2": card("sv3-2", "Ditto"),
    "sv3-3": card("sv3-3", "Mew ex", 20),
  };

  function renderWanted(ids: string[], owned: string[] = []) {
    writeGoals({ v: 1, sets: [], cards: ids });
    return render(<GetSide ownedFinishes={(id) => (owned.includes(id) ? ["holo"] : [])} />, {
      wrapper: wrap(async (id) => {
        const found = WANTED[id];
        if (!found) throw new Error("not found");
        return { ...found, tcgplayer: undefined } as unknown as PokemonCardDetails;
      }),
    });
  }

  const wantList = () => screen.getByRole("list", { name: "From your want list" });

  it("lists a wanted card, adds it with a tap and takes it back on Remove", async () => {
    const user = userEvent.setup();
    renderWanted(["sv3-1", "sv3-3"], ["sv3-3"]);
    const pick = await screen.findByRole("button", { name: /^Get Pidgeot ex/ });
    expect(pick).toHaveTextContent("$7.00");
    expect(screen.queryByText("Mew ex")).not.toBeInTheDocument();
    await user.click(pick);
    expect(screen.getByRole("list", { name: "Cards you get" })).toHaveTextContent("Pidgeot ex");
    expect(screen.getByTestId("get-total")).toHaveTextContent("1 card · $7.00");
    expect(screen.queryByRole("button", { name: /^Get Pidgeot ex/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Remove Pidgeot ex/ }));
    expect(await screen.findByRole("button", { name: /^Get Pidgeot ex/ })).toBeInTheDocument();
  });

  it("reads Unpriced, and a card that fails to load leaves the others usable", async () => {
    renderWanted(["sv3-999", "sv3-2"]);
    expect(await screen.findByRole("button", { name: /^Get Ditto/ })).toHaveTextContent("Unpriced");
    expect(
      await screen.findByRole("button", { name: "Try again: sv3-999" }, { timeout: 4000 }),
    ).toBeEnabled();
    expect(wantList()).toHaveTextContent("Could not load this card");
    expect(screen.getByLabelText("Add a card you would get")).toBeEnabled();
  });

  it("says where wanted cards come from when there are none", () => {
    renderWanted([]);
    expect(screen.getByText(/mark Want on card details appear here/)).toBeInTheDocument();
  });

  it("says so when every wanted card is already on this side", async () => {
    const user = userEvent.setup();
    renderWanted(["sv3-1"]);
    await user.click(await screen.findByRole("button", { name: /^Get Pidgeot ex/ }));
    expect(screen.getByText(/Every wanted card is added/)).toBeInTheDocument();
  });
});
