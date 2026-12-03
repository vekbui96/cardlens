import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  InputProvider,
  CatalogProvider,
  RepositoriesProvider,
  LayoutModeProvider,
} from "../../../app/contexts.tsx";
import { NavigationProvider } from "../../../app/NavigationProvider.tsx";
import { LibraryProvider } from "../../../app/LibraryProvider.tsx";
import { MockInputAdapter } from "../../../integrations/meta/MockInputAdapter.ts";
import { MockPokemonProvider } from "../../../integrations/pokemon/index.ts";
import { clearAllStorage } from "../../../storage/versioned.ts";
import { TradeShareScreen } from "./TradeShareScreen.tsx";
import { LiveShowcaseScreen } from "./LiveShowcaseScreen.tsx";

const RETRY_COPY = "Could not load this link. It may still be valid, try again.";

function harness() {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <InputProvider value={{ adapter: new MockInputAdapter(), mock: new MockInputAdapter() }}>
          <RepositoriesProvider>
            <CatalogProvider base={new MockPokemonProvider({})}>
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
  };
}

function answer(status: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status })),
  );
}

beforeEach(() => clearAllStorage());
afterEach(() => vi.unstubAllGlobals());

describe.each([
  ["trade", TradeShareScreen, "This trade link is no longer shared"],
  ["set", LiveShowcaseScreen, "This link is no longer shared"],
] as const)("a v2 %s link that does not load", (_kind, Screen, goneCopy) => {
  it.each([404, 410])("is no longer shared when the server answers %i", async (status) => {
    answer(status);
    render(<Screen shareId="abc" />, { wrapper: harness() });
    expect(await screen.findByRole("heading", { name: goneCopy }, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(RETRY_COPY)).toBeNull();
  });

  it.each([503, 500])("is not called revoked when the server answers %i", async (status) => {
    answer(status);
    render(<Screen shareId="abc" />, { wrapper: harness() });
    expect(await screen.findByText(RETRY_COPY, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(goneCopy)).toBeNull();
  });

  it("is not called revoked when the network fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    render(<Screen shareId="abc" />, { wrapper: harness() });
    expect(await screen.findByText(RETRY_COPY, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByText(goneCopy)).toBeNull();
  });
});
