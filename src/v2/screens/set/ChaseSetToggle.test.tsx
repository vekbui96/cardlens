import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChaseSetToggle } from "./ChaseSetToggle.tsx";
import { isChasing, readGoals } from "../../../storage/goals.ts";

beforeEach(() => localStorage.clear());

describe("ChaseSetToggle", () => {
  it("starts off, turns on and off, and stores the goal", async () => {
    const user = userEvent.setup();
    render(<ChaseSetToggle setId="sv3" />);
    const btn = screen.getByRole("button", { name: "Chase this set" });
    expect(btn).toHaveAttribute("aria-pressed", "false");
    await user.click(btn);
    expect(screen.getByRole("button", { name: "Chasing this set" })).toHaveAttribute("aria-pressed", "true");
    expect(isChasing(readGoals(), "sv3")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Chasing this set" }));
    expect(isChasing(readGoals(), "sv3")).toBe(false);
  });

  it("stays on after a remount (reload) and per set", async () => {
    const user = userEvent.setup();
    const first = render(<ChaseSetToggle setId="sv3" />);
    await user.click(screen.getByRole("button", { name: "Chase this set" }));
    first.unmount();
    const again = render(<ChaseSetToggle setId="sv3" />);
    expect(screen.getByRole("button", { name: "Chasing this set" })).toBeInTheDocument();
    again.rerender(<ChaseSetToggle setId="sv4" />);
    expect(screen.getByRole("button", { name: "Chase this set" })).toBeInTheDocument();
  });
});
