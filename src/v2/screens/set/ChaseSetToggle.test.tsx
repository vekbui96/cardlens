import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("ChaseSetToggle target choice", () => {
  afterEach(() => vi.restoreAllMocks());
  const scope = () => readGoals().sets.find((s) => s.setId === "sv3")?.scope;
  const chip = (name: string) => screen.getByRole("button", { name });

  it("offers no choice before chasing, or for a set without a base run", async () => {
    const user = userEvent.setup();
    const view = render(<ChaseSetToggle setId="sv3" />);
    await user.click(chip("Chase this set"));
    expect(screen.queryByRole("button", { name: "Every card" })).not.toBeInTheDocument();
    view.rerender(<ChaseSetToggle setId="sv4" hasBaseRun />);
    expect(screen.queryByRole("button", { name: "Every card" })).not.toBeInTheDocument();
  });

  it("starts as Base set and keeps the chosen target after a remount", async () => {
    const user = userEvent.setup();
    const first = render(<ChaseSetToggle setId="sv3" hasBaseRun />);
    await user.click(chip("Chase this set"));
    expect(chip("Base set")).toHaveAttribute("aria-pressed", "true");
    await user.click(chip("Every card"));
    expect(chip("Every card")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Base set")).toHaveAttribute("aria-pressed", "false");
    expect(scope()).toBe("every");
    first.unmount();
    render(<ChaseSetToggle setId="sv3" hasBaseRun />);
    expect(chip("Every card")).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the old target when the write fails, then Try again saves", async () => {
    const user = userEvent.setup();
    render(<ChaseSetToggle setId="sv3" hasBaseRun />);
    await user.click(chip("Chase this set"));
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await user.click(chip("Every card"));
    expect(chip("Base set")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save this goal");
    full.mockRestore();
    await user.click(chip("Try again"));
    expect(chip("Every card")).toHaveAttribute("aria-pressed", "true");
    expect(scope()).toBe("every");
  });
});

describe("ChaseSetToggle when the goal cannot be saved", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Call after the first render: a store created while writes fail would fall back to memory. */
  const fillStorage = () =>
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

  it("stays off and says so, then Try again saves", async () => {
    const user = userEvent.setup();
    render(<ChaseSetToggle setId="sv3" />);
    const full = fillStorage();
    await user.click(screen.getByRole("button", { name: "Chase this set" }));
    expect(screen.getByRole("button", { name: "Chase this set" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save this goal");

    // Still full: the notice stays.
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save this goal");

    full.mockRestore();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Chasing this set" })).toHaveAttribute("aria-pressed", "true");
    expect(isChasing(readGoals(), "sv3")).toBe(true);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("stays on when stopping fails, and a later successful press clears the notice", async () => {
    const user = userEvent.setup();
    render(<ChaseSetToggle setId="sv3" />);
    await user.click(screen.getByRole("button", { name: "Chase this set" }));
    const full = fillStorage();
    await user.click(screen.getByRole("button", { name: "Chasing this set" }));
    expect(screen.getByRole("button", { name: "Chasing this set" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save this goal");

    full.mockRestore();
    await user.click(screen.getByRole("button", { name: "Chasing this set" }));
    expect(screen.getByRole("button", { name: "Chase this set" })).toHaveAttribute("aria-pressed", "false");
    expect(isChasing(readGoals(), "sv3")).toBe(false);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a target only once it is saved", async () => {
    const user = userEvent.setup();
    const onStored = vi.fn();
    render(<ChaseSetToggle setId="sv3" onStored={onStored} />);
    const full = fillStorage();
    await user.click(screen.getByRole("button", { name: "Chase this set" }));
    expect(onStored).not.toHaveBeenCalled();
    full.mockRestore();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onStored).toHaveBeenCalledTimes(1);
    expect(onStored).toHaveBeenCalledWith("base");
  });

  it("clears the notice when the set changes", async () => {
    const user = userEvent.setup();
    const view = render(<ChaseSetToggle setId="sv3" />);
    fillStorage();
    await user.click(screen.getByRole("button", { name: "Chase this set" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    view.rerender(<ChaseSetToggle setId="sv4" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
