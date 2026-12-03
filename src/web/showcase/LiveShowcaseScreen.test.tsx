import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  InputProvider,
  CatalogProvider,
  RepositoriesProvider,
  LayoutModeProvider,
} from "../../app/contexts.tsx";
import { NavigationProvider } from "../../app/NavigationProvider.tsx";
import { LibraryProvider } from "../../app/LibraryProvider.tsx";
import { MockInputAdapter } from "../../integrations/meta/MockInputAdapter.ts";
import { MockPokemonProvider } from "../../integrations/pokemon/index.ts";
import { clearAllStorage } from "../../storage/versioned.ts";
import { LiveShowcaseScreen } from "./LiveShowcaseScreen.tsx";

const RETRY_COPY = "Could not load this link. It may still be valid, try again.";
const GONE_COPY = "This link is no longer shared";

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <InputProvider value={{ adapter: new MockInputAdapter(), mock: new MockInputAdapter() }}>
        <RepositoriesProvider>
          <CatalogProvider base={new MockPokemonProvider({})}>
            <LayoutModeProvider mode="web">
              <NavigationProvider>
                <LibraryProvider>
                  <LiveShowcaseScreen shareId="abc" />
                </LibraryProvider>
              </NavigationProvider>
            </LayoutModeProvider>
          </CatalogProvider>
        </RepositoriesProvider>
      </InputProvider>
    </QueryClientProvider>,
  );
}

function answer(status: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status })),
  );
}

beforeEach(() => clearAllStorage());
afterEach(() => vi.unstubAllGlobals());

describe("LiveShowcaseScreen, a link that does not load", () => {
  it("says a link the server does not know is no longer shared", async () => {
    answer(404);
    renderScreen();
    expect(await screen.findByText(GONE_COPY, {}, { timeout: 4000 })).toBeTruthy();
  });

  it.each([503, 500])("does not call a link revoked when the server answers %i", async (status) => {
    answer(status);
    renderScreen();
    expect(await screen.findByText(RETRY_COPY, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(GONE_COPY)).toBeNull();
  });

  it("does not call a link revoked when the network fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    renderScreen();
    expect(await screen.findByText(RETRY_COPY, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
