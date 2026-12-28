import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PriceHistory } from "./PriceHistoryPanel.tsx";
import type { PriceDay } from "../../../models/priceWatch.ts";

const day = (d: string, price: number): PriceDay => ({ day: d, prices: { normal: price }, at: 1 });

describe("PriceHistory", () => {
  it("says there are not enough days yet with no days", () => {
    render(<PriceHistory state={{ status: "ready", days: [] }} />);
    expect(screen.getByText(/Not enough days yet/)).toBeTruthy();
  });

  it("says there are not enough days yet with one day", () => {
    render(<PriceHistory state={{ status: "ready", days: [day("2026-12-01", 1)] }} />);
    expect(screen.getByText(/Not enough days yet/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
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
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain("4 recorded");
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
