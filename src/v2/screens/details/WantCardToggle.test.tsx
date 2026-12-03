import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { readGoals, writeGoals, EMPTY_GOALS } from "../../../storage/goals.ts";
import { WantCardToggle } from "./WantCardToggle.tsx";

describe("WantCardToggle", () => {
  beforeEach(() => localStorage.clear());

  it("adds and removes the card in the goals store", () => {
    writeGoals({ ...EMPTY_GOALS, sets: [{ setId: "sv1", scope: "base" }] });
    render(<WantCardToggle cardId="sv3-223" />);
    const button = screen.getByRole("button", { name: "+ Want" });
    expect(button.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(button);
    expect(readGoals().cards).toEqual(["sv3-223"]);
    expect(screen.getByRole("button", { name: "✓ Wanted" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(button);
    expect(readGoals().cards).toEqual([]);
    expect(readGoals().sets).toEqual([{ setId: "sv1", scope: "base" }]);
  });

  it("reads the stored state, and again when the card changes", () => {
    writeGoals({ ...EMPTY_GOALS, cards: ["sv3-223"] });
    const { rerender } = render(<WantCardToggle cardId="sv3-223" />);
    expect(screen.getByRole("button", { name: "✓ Wanted" })).toBeTruthy();
    rerender(<WantCardToggle cardId="base1-4" />);
    expect(screen.getByRole("button", { name: "+ Want" })).toBeTruthy();
  });
});
