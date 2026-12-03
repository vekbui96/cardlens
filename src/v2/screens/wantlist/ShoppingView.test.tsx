import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { buildShopping } from "./shopping.ts";
import { ShoppingView } from "./ShoppingView.tsx";

const base = { setName: "Set", collectorNumber: "1", finish: "normal" };
const list = buildShopping([
  { ...base, cardId: "x-1", name: "Big", price: 40 },
  { ...base, cardId: "x-2", name: "Small", price: 10 },
  { ...base, cardId: "x-3", name: "Mystery", price: null },
]);

describe("ShoppingView", () => {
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
});
