import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SyncState } from "../../../app/LibraryProvider.tsx";
import { CollectionScreen } from "./CollectionScreen.tsx";

/** The sync button on its own: everything else on the screen is stubbed. */
const library = vi.hoisted(() => ({ state: "idle" as string, syncNow: vi.fn() }));

vi.mock("../../../app/LibraryProvider.tsx", () => ({
  useLibrary: () => ({
    collection: [],
    ownedCountsBySet: new Map(),
    ownedNumbersBySet: new Map(),
    totalFinishesOwned: 0,
    syncStatus: { state: library.state, pending: 0, lastSyncAt: 0 },
    syncNow: library.syncNow,
  }),
}));
vi.mock("../../../app/NavigationProvider.tsx", () => ({
  useNavigation: () => ({ screen: { name: "collection" }, push: vi.fn() }),
}));
vi.mock("../../../hooks/useConnectDevice.ts", () => ({ useConnectDevice: () => vi.fn() }));
vi.mock("../../../hooks/useSets.ts", () => ({
  useSets: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
}));
vi.mock("../../../hooks/useLibraryValue.ts", () => ({
  useLibraryValue: () => ({ bySet: new Map(), pending: false }),
}));
vi.mock("./setGroups.ts", () => ({ groupSets: () => [], setWorths: () => new Map(), summaryLine: () => "" }));
vi.mock("./ValuePanel.tsx", () => ({ ValuePanel: () => null }));
vi.mock("./SetsView.tsx", () => ({ SetsView: () => null }));
vi.mock("./OwnedView.tsx", () => ({ OwnedView: () => null }));
vi.mock("./BackupSection.tsx", () => ({ BackupSection: () => null }));

function show(state: SyncState) {
  library.state = state;
  render(<CollectionScreen />);
  return screen.getByRole("button", { name: /^Sync:/ });
}

afterEach(() => {
  cleanup();
  library.syncNow.mockClear();
});

describe("Collection sync button", () => {
  it("retries and says why when a server data file is unavailable", () => {
    const button = show("unavailable");

    expect(screen.getByTestId("collection-sync-hint").textContent).toBe(
      "A data file on the server needs attention",
    );
    fireEvent.click(button);
    expect(library.syncNow).toHaveBeenCalledTimes(1);
  });

  it("stays a no-op, with no extra line, when sync is off on the server", () => {
    fireEvent.click(show("disabled"));

    expect(library.syncNow).not.toHaveBeenCalled();
    expect(screen.queryByTestId("collection-sync-hint")).toBeNull();
  });

  it.each<SyncState>(["off", "idle", "syncing", "offline", "bad-token"])("adds no line when %s", (state) => {
    show(state);

    expect(screen.queryByTestId("collection-sync-hint")).toBeNull();
  });
});

describe("Collection sync reason during a retry", () => {
  function showStates(...states: SyncState[]) {
    const [first, ...rest] = states;
    library.state = first!;
    const view = render(<CollectionScreen />);
    return rest.map((state) => {
      library.state = state;
      view.rerender(<CollectionScreen />);
      return screen.queryByTestId("collection-sync-hint");
    });
  }

  it("keeps the same line mounted until the retry fails the same way", () => {
    library.state = "unavailable";
    const view = render(<CollectionScreen />);
    const line = screen.getByTestId("collection-sync-hint");

    for (const state of ["syncing", "unavailable"] as const) {
      library.state = state;
      view.rerender(<CollectionScreen />);
      expect(screen.getByTestId("collection-sync-hint")).toBe(line);
      expect(line.textContent).toBe("A data file on the server needs attention");
      expect(line.hasAttribute("data-retrying")).toBe(state === "syncing");
    }
  });

  it.each<SyncState>(["idle", "offline", "bad-token", "disabled", "off"])(
    "drops the line when the retry ends %s",
    (end) => {
      const [during, after] = showStates("unavailable", "syncing", end);

      expect(during).not.toBeNull();
      expect(after).toBeNull();
    },
  );

  it("does not bring the line back for a later sync", () => {
    const [, , later] = showStates("unavailable", "syncing", "idle", "syncing");

    expect(later).toBeNull();
  });
});
