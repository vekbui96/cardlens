import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { buildShopping } from "./shopping.ts";
import { resetShoppingMemory } from "./shoppingMemory.ts";
import { ShoppingView } from "./ShoppingView.tsx";

const base = { setName: "Set", collectorNumber: "1", finish: "normal" };
const list = buildShopping([
  { ...base, cardId: "x-1", name: "Big", price: 40 },
  { ...base, cardId: "x-2", name: "Small", price: 10 },
  { ...base, cardId: "x-3", name: "Mystery", price: null },
]);

describe("ShoppingView", () => {
  beforeEach(resetShoppingMemory);

  it("offers Download CSV with the list, and a partial note when a set did not load", () => {
    const view = render(<ShoppingView list={list} notLoaded={[]} ready />);
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
    expect(screen.queryByText(/Partial list/)).toBeNull();
    view.rerender(<ShoppingView list={list} notLoaded={["Obsidian Flames"]} ready />);
    expect(screen.getByText("Partial list: Obsidian Flames could not be loaded")).toBeTruthy();
  });

  it("has no Download CSV when nothing is listed", () => {
    render(<ShoppingView list={buildShopping([])} notLoaded={[]} ready />);
    expect(screen.queryByRole("button", { name: "Download CSV" })).toBeNull();
  });

  it("keeps the typed budget and ticks when it is closed and opened again", () => {
    const first = render(<ShoppingView list={list} notLoaded={[]} ready />);
    const status = () => screen.getByRole("status");
    expect(status().hasAttribute("data-restored")).toBe(false);
    fireEvent.change(screen.getByLabelText("Shopping budget (USD)"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Big/ }));
    first.unmount();

    render(<ShoppingView list={list} notLoaded={[]} ready />);
    expect(screen.getByLabelText<HTMLInputElement>("Shopping budget (USD)").value).toBe("45");
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Big/ }).checked).toBe(true);
    expect(screen.getByTestId("shopping-total")).toHaveTextContent("Picked: 1 card, $40.00");
    expect(status().hasAttribute("data-restored")).toBe(true);
  });

  it("does not count a held tick for a card that has left the list", () => {
    const first = render(<ShoppingView list={list} notLoaded={[]} ready />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Big/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Small/ }));
    first.unmount();

    render(<ShoppingView list={buildShopping([list.priced[1]!])} notLoaded={[]} ready />);
    expect(screen.getByTestId("shopping-total")).toHaveTextContent("Picked: 1 card, $10.00");
  });

  it("runs a total against the typed budget as cards are ticked, leaving unpriced ones out", () => {
    render(<ShoppingView list={list} notLoaded={[]} ready />);
    expect(screen.getByTestId("shopping-budget")).toHaveTextContent("No budget set");
    expect(screen.getByTestId("shopping-total")).toHaveTextContent("Picked: 0 cards, $0.00");
    fireEvent.change(screen.getByLabelText("Shopping budget (USD)"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Big/ }));
    expect(screen.getByTestId("shopping-total")).toHaveTextContent("Picked: 1 card, $40.00");
    expect(screen.getByTestId("shopping-budget")).toHaveTextContent("$5.00 left of $45.00");
    fireEvent.click(screen.getByRole("checkbox", { name: /Small/ }));
    expect(screen.getByTestId("shopping-budget")).toHaveTextContent("$5.00 over the $45.00 budget");
    expect(screen.getByText("1 not in the total")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Mystery/ })).toBeNull();
  });

  it("keeps counting a ticked card that a filter hides, and says so", () => {
    const filtered = buildShopping(list.priced.filter((e) => e.cardId === "x-2"));
    const view = render(<ShoppingView list={list} all={list} notLoaded={[]} ready />);
    fireEvent.change(screen.getByLabelText("Shopping budget (USD)"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Big/ }));
    expect(screen.queryByText(/hidden by filters/)).toBeNull();

    view.rerender(<ShoppingView list={filtered} all={list} notLoaded={[]} ready />);
    expect(screen.getByTestId("shopping-total")).toHaveTextContent("Picked: 1 card, $40.00");
    expect(screen.getByTestId("shopping-budget")).toHaveTextContent("$5.00 left of $45.00");
    expect(screen.getByText("1 picked hidden by filters")).toBeTruthy();

    view.rerender(<ShoppingView list={list} all={list} notLoaded={[]} ready />);
    expect(screen.queryByText(/hidden by filters/)).toBeNull();

    // No longer listed at all (now owned, say): the stale tick counts for nothing.
    view.rerender(<ShoppingView list={filtered} all={filtered} notLoaded={[]} ready />);
    expect(screen.getByTestId("shopping-total")).toHaveTextContent("Picked: 0 cards, $0.00");
    expect(screen.queryByText(/hidden by filters/)).toBeNull();
  });
});
