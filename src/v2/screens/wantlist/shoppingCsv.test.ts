import { describe, expect, it } from "vitest";
import { buildShopping } from "./shopping.ts";
import { shoppingCsvFileName, shoppingToCsv } from "./shoppingCsv.ts";

const base = { setName: "Set", collectorNumber: "1", finish: "normal" };

describe("shoppingToCsv", () => {
  it("lists priced cards most expensive first, then unpriced ones as 'unpriced'", () => {
    const list = buildShopping([
      { ...base, cardId: "x-1", name: "Small", price: 10 },
      { ...base, cardId: "x-2", name: "Mystery", price: null },
      { ...base, cardId: "x-3", name: "Big", price: 40.5 },
    ]);
    expect(shoppingToCsv(list).split("\r\n")).toEqual([
      "name,set,number,printing,price_usd",
      "Big,Set,1,Normal,40.50",
      "Small,Set,1,Normal,10.00",
      "Mystery,Set,1,Normal,unpriced",
      "",
    ]);
  });

  it("quotes commas and quotes, and defuses a leading formula character", () => {
    const list = buildShopping([
      { ...base, cardId: "x-1", name: 'Pikachu, "Surfing"', setName: "=SUM(A1)", price: 5 },
    ]);
    expect(shoppingToCsv(list)).toContain(`"Pikachu, ""Surfing""",'=SUM(A1),1,Normal,5.00`);
  });

  it("is just the header for an empty list", () => {
    expect(shoppingToCsv(buildShopping([]))).toBe("name,set,number,printing,price_usd\r\n");
  });

  it("ends with a 'Not included' row when a set did not load", () => {
    const list = buildShopping([{ ...base, cardId: "x-1", name: "Big", price: 40.5 }]);
    expect(shoppingToCsv(list, ["Obsidian Flames"]).split("\r\n")).toEqual([
      "name,set,number,printing,price_usd",
      "Big,Set,1,Normal,40.50",
      "Not included: Obsidian Flames could not be loaded",
      "",
    ]);
  });

  it("quotes the row when several names make it contain a comma", () => {
    const list = buildShopping([]);
    expect(shoppingToCsv(list, ["A", "B"])).toContain(`"Not included: A, B could not be loaded"\r\n`);
  });

  it("is unchanged when nothing failed to load", () => {
    const list = buildShopping([{ ...base, cardId: "x-1", name: "Big", price: 40.5 }]);
    expect(shoppingToCsv(list, [])).toBe(shoppingToCsv(list));
  });

  it("names the file from the local date", () => {
    expect(shoppingCsvFileName(new Date(2026, 11, 6))).toBe("cardlens-shopping-2026-12-06.csv");
  });
});
