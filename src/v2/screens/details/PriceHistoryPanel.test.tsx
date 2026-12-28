import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PriceHistory } from "./PriceHistoryPanel.tsx";
import type { PriceDay } from "../../../models/priceWatch.ts";

const day = (d: string, price: number): PriceDay => ({ day: d, prices: { normal: price }, at: 1 });

describe("PriceHistory", () => {
  it("says prices are daily and when the line appears, with no days", () => {
    render(<PriceHistory state={{ status: "ready", days: [] }} />);
    expect(screen.getByText(/recorded once a day.*the line appears after two days/)).toBeTruthy();
    expect(screen.getByText(/None recorded yet/)).toBeTruthy();
  });

  it("shows the first recorded price with one day, and no line", () => {
    render(<PriceHistory state={{ status: "ready", days: [day("2026-12-01", 1)] }} />);
    expect(screen.getByText(/the line appears after two days.*One day recorded so far/)).toBeTruthy();
    expect(screen.getByText(/Last recorded/).textContent).toBe("Last recorded: $1.00 on Dec 1 · Normal");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("labels the high, the low and both end dates", () => {
    const { container } = render(
      <PriceHistory
        state={{
          status: "ready",
          days: [day("2026-12-01", 1.2), day("2026-12-02", 1.6), day("2026-12-03", 1.5)],
        }}
      />,
    );
    expect(screen.getByText("High").textContent).toBe("High$1.60");
    expect(screen.getByText("Low").textContent).toBe("Low$1.20");
    expect(screen.getByText("Dec 1")).toBeTruthy();
    expect(screen.getByText("Dec 3")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Normal price from Dec 1 to Dec 3. First $1.20 on Dec 1, last $1.50 on Dec 3. " +
        "High $1.60 on Dec 2, low $1.20 on Dec 1. 3 days recorded.",
    );
    // A 40-cent move uses the whole height: the high is on the top guide, not partway.
    expect(container.querySelector("path")?.getAttribute("d")).toBe("M6,174 L300,14 L594,54");
  });

  it("puts the year on the dates when the days cross one", () => {
    render(<PriceHistory state={{ status: "ready", days: [day("2026-12-31", 1), day("2027-01-01", 2)] }} />);
    expect(screen.getByText("Dec 31, 2026")).toBeTruthy();
    expect(screen.getByText("Jan 1, 2027")).toBeTruthy();
  });

  it("says a price that never moved did not change", () => {
    render(
      <PriceHistory state={{ status: "ready", days: [day("2026-12-01", 1.5), day("2026-12-02", 1.5)] }} />,
    );
    expect(screen.getByText("No change").textContent).toBe("No change$1.50");
    expect(screen.queryByText("High")).toBeNull();
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("No change: $1.50 throughout.");
  });

  it("follows the printing priced above it, not the one recorded longest", () => {
    const days: PriceDay[] = [
      { day: "2026-12-01", prices: { holo: 58 }, at: 1 },
      { day: "2026-12-02", prices: { holo: 58, normal: 1.4 }, at: 1 },
      { day: "2026-12-03", prices: { holo: 59, normal: 1.5 }, at: 1 },
    ];
    render(<PriceHistory state={{ status: "ready", days }} market={{ finish: "normal", price: 1.5 }} />);
    expect(screen.getByText(/Last recorded/).textContent).toContain("$1.50 on Dec 3 · Normal");
    expect(screen.getByText(/can differ from the market price above/)).toBeTruthy();
  });

  it("says so when it has to follow another printing", () => {
    const days = [day("2026-12-01", 1), day("2026-12-02", 2)];
    render(<PriceHistory state={{ status: "ready", days }} market={{ finish: "holo", price: 58 }} />);
    expect(
      screen.getByText("2 days recorded. No line yet for Holofoil, the printing priced above."),
    ).toBeTruthy();
  });

  it("draws a gap as two separate runs", () => {
    const { container } = render(
      <PriceHistory
        state={{
          status: "ready",
          days: [day("2026-12-01", 1), day("2026-12-02", 2), day("2026-12-05", 3), day("2026-12-06", 2.5)],
        }}
      />,
    );
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain(
      "4 days recorded, 2 without a price.",
    );
    expect(container.querySelectorAll("path")).toHaveLength(2);
  });

  it("shows Retry on an error and calls it", () => {
    const retry = vi.fn();
    render(<PriceHistory state={{ status: "error", retrying: false, retry }} />);
    fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("asks to connect the device when there is no token", () => {
    render(<PriceHistory state={{ status: "off" }} />);
    expect(screen.getByText(/Connect this device in Settings/)).toBeTruthy();
  });
});
