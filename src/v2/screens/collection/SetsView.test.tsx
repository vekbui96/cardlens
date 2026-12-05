import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SetsView } from "./SetsView.tsx";
import type { SetGroups } from "./setGroups.ts";

const NO_GROUPS: SetGroups = {
  inProgress: [],
  complete: [],
  rest: [],
  started: [],
  hiddenByFilter: 0,
};

function renderView(props: { isError: boolean; onRetry: () => void; hasCollection?: boolean }) {
  return render(
    <SetsView
      groups={NO_GROUPS}
      isLoading={false}
      query=""
      onQuery={() => {}}
      hasCollection
      sort="recent"
      onSort={() => {}}
      {...props}
    />,
  );
}

const precedes = (a: Element, b: Element) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("SetsView with a set list that failed", () => {
  it("puts the failure above the first-run panel, once", () => {
    renderView({ isError: true, onRetry: () => {}, hasCollection: false });

    const retry = screen.getByRole("button", { name: "Try again" });
    expect(precedes(retry, screen.getByRole("heading", { name: "Nothing tracked yet" }))).toBe(true);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("sends Browse sets to the failure", async () => {
    renderView({ isError: true, onRetry: () => {}, hasCollection: false });

    await userEvent.click(screen.getByRole("link", { name: /Browse sets/ }));

    expect(screen.getByRole("group", { name: "Set list problem" })).toHaveFocus();
  });

  it("leaves the failure below the filter when something is owned", () => {
    renderView({ isError: true, onRetry: () => {} });

    const filter = screen.getByRole("searchbox", { name: "Filter sets" });
    expect(precedes(filter, screen.getByRole("button", { name: "Try again" }))).toBe(true);
    expect(screen.queryByRole("group", { name: "Set list problem" })).not.toBeInTheDocument();
  });
});

describe("SetsView errors use the shared ErrorNotice", () => {
  it("says the catalog did not answer inside an alert, and retries from the shared button", async () => {
    const onRetry = vi.fn();
    renderView({ isError: true, onRetry });

    expect(screen.getByRole("heading", { name: "Sets could not be loaded" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/set catalog did not answer/i);
    // The button sits outside the alert region, so it is not read out with the message.
    expect(screen.getByRole("alert")).not.toHaveTextContent("Try again");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("offers the same retry when the catalog answered with no sets", async () => {
    const onRetry = vi.fn();
    renderView({ isError: false, onRetry });

    expect(screen.getByRole("heading", { name: "No sets loaded" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/returned no sets/i);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
