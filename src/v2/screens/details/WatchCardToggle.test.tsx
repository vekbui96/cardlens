import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RepositoriesProvider } from "../../../app/contexts.tsx";
import { Repositories } from "../../../storage/repositories.ts";
import {
  EMPTY_PRICE_WATCH,
  MAX_WATCHED,
  readPriceWatch,
  writePriceWatch,
} from "../../../storage/priceWatch.ts";
import { readGoals } from "../../../storage/goals.ts";
import { WatchCardToggle } from "./WatchCardToggle.tsx";

function wrap(repos: Repositories) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <RepositoriesProvider value={repos}>{children}</RepositoriesProvider>;
  };
}

describe("WatchCardToggle", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it("watches and unwatches the card in its own store, leaving goals alone", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<WatchCardToggle cardId="sv3-223" />, { wrapper: wrap(new Repositories()) });
    const button = screen.getByRole("button", { name: "+ Watch" });
    expect(button.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(button);
    expect(readPriceWatch().cards).toEqual(["sv3-223"]);
    expect(screen.getByRole("button", { name: "✓ Watching" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button);
    expect(readPriceWatch().cards).toEqual([]);
    expect(readGoals().cards).toEqual([]);
    // No token on this device: nothing is sent.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pushes the whole list with the sync token, and a failed push changes nothing on screen", async () => {
    const repos = new Repositories();
    repos.setSyncSettings({ token: "tok" });
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetchMock);
    writePriceWatch({ ...EMPTY_PRICE_WATCH, cards: ["base1-4"] });

    render(<WatchCardToggle cardId="sv3-223" />, { wrapper: wrap(repos) });
    fireEvent.click(screen.getByRole("button", { name: "+ Watch" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/value-history\/watch$/);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(init.body))).toEqual({ watched: ["base1-4", "sv3-223"] });
    expect(screen.getByRole("button", { name: "✓ Watching" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads the stored state again when the card changes, and says when the list is full", () => {
    vi.stubGlobal("fetch", vi.fn());
    const cards = Array.from({ length: MAX_WATCHED }, (_, i) => `sv1-${i + 1}`);
    writePriceWatch({ ...EMPTY_PRICE_WATCH, cards });
    const { rerender } = render(<WatchCardToggle cardId="sv1-1" />, { wrapper: wrap(new Repositories()) });
    expect(screen.getByRole("button", { name: "✓ Watching" })).toBeTruthy();

    rerender(<WatchCardToggle cardId="sv3-223" />);
    const full = screen.getByRole("button", { name: `Watch list full (${MAX_WATCHED} cards)` });
    expect((full as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(full);
    expect(readPriceWatch().cards).toHaveLength(MAX_WATCHED);
  });
});
