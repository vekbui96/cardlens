import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  CatalogProvider,
  InputProvider,
  LayoutModeProvider,
  RepositoriesProvider,
} from "../../../app/contexts.tsx";
import { NavigationProvider } from "../../../app/NavigationProvider.tsx";
import { LibraryProvider } from "../../../app/LibraryProvider.tsx";
import { MockInputAdapter } from "../../../integrations/meta/MockInputAdapter.ts";
import { MockPokemonProvider } from "../../../integrations/pokemon/index.ts";
import { clearAllStorage } from "../../../storage/versioned.ts";
import { chaseSet, EMPTY_GOALS, writeGoals } from "../../../storage/goals.ts";
import { SetCardsScreen } from "./SetCardsScreen.tsx";

/** "To finish" on the Set screen follows the chase target: a base-set goal leaves secrets out. */

const fixture = vi.hoisted(() => {
  const numbers = ["1", "2", "3"];
  const prices: Record<string, number> = { "1": 4, "2": 1, "3": 50 };
  const cards = numbers.map((n) => ({
    id: `sv3-${n}`,
    name: `Card ${n}`,
    setName: "Obsidian Flames",
    setCode: "sv3",
    collectorNumber: n,
  }));
  return {
    sets: { data: [] as unknown[] },
    view: {
      cards,
      finishesFor: () => ["normal"],
      priceFor: (n: string) => prices[n],
      printings: { tcgdexSetId: "sv3", byNumber: { "1": [], "2": [], "3": [] } },
      masterTotal: 3,
      isLoading: false,
      failed: false,
      refetch: () => {},
    },
  };
});

vi.mock("../../../hooks/useSetView.ts", () => ({ useSetView: () => fixture.view }));
vi.mock("../../../hooks/useSets.ts", () => ({ useSets: () => fixture.sets }));
vi.mock("./SetSwitcher.tsx", () => ({ SetSwitcher: () => null }));

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <InputProvider value={{ adapter: new MockInputAdapter(), mock: new MockInputAdapter() }}>
        <RepositoriesProvider>
          <CatalogProvider base={new MockPokemonProvider()}>
            <LayoutModeProvider mode="web">
              <NavigationProvider>
                <LibraryProvider>{children}</LibraryProvider>
              </NavigationProvider>
            </LayoutModeProvider>
          </CatalogProvider>
        </RepositoriesProvider>
      </InputProvider>
    </QueryClientProvider>
  );
}

const EVERY = "To finish: 3 printings missing, 3 priced, about $55.00";
const BASE = "Base set · To finish: 2 printings missing, 2 priced, about $5.00";

const show = () => render(<SetCardsScreen setId="sv3" setName="Obsidian Flames" />, { wrapper: Wrapper });
const line = () => screen.getByTestId("finish-line");
const chip = (name: string) => screen.getByRole("button", { name });

describe("SetCardsScreen finishing line and the chase target", () => {
  beforeEach(() => {
    clearAllStorage();
    localStorage.clear();
    fixture.sets.data = [{ id: "sv3", name: "Obsidian Flames", printedTotal: 2, total: 3 }];
  });

  it("leaves secrets out for a set chased as its base set", () => {
    writeGoals(chaseSet(EMPTY_GOALS, "sv3", "base"));
    show();
    expect(line()).toHaveTextContent(BASE);
  });

  it("follows the chips as soon as they are tapped", async () => {
    const user = userEvent.setup();
    show();
    expect(line().textContent).toBe(EVERY);
    await user.click(chip("Chase this set"));
    expect(line().textContent).toBe(BASE);
    await user.click(chip("Every card"));
    expect(line().textContent).toBe(EVERY);
    await user.click(chip("Base set"));
    expect(line().textContent).toBe(BASE);
    await user.click(chip("Chasing this set"));
    expect(line().textContent).toBe(EVERY);
  });

  it("leaves the line alone for a one-tier set, even chased as base", () => {
    fixture.sets.data = [{ id: "sv3", name: "Obsidian Flames", printedTotal: 3, total: 3 }];
    writeGoals(chaseSet(EMPTY_GOALS, "sv3", "base"));
    show();
    expect(line().textContent).toBe(EVERY);
  });
});
