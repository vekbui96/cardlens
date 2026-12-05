import { describe, expect, it } from "vitest";
import {
  budgetLine,
  buildShopping,
  filterSingles,
  parseBudget,
  singleOnlyRarities,
  pickedTotal,
  shoppingText,
  unloadedPicks,
  wantedLine,
  withSingleRarities,
  withSingleSets,
  type ShoppingEntry,
} from "./shopping.ts";

describe("picks whose card has not loaded", () => {
  const loaded = buildShopping([
    { cardId: "sv1-2", name: "A", setName: "One", collectorNumber: "2", finish: "normal", price: 3 },
  ]);
  const nothing = { setListMissing: false, sets: [], cards: [] };
  const count = (ids: string[], waiting: Partial<Parameters<typeof unloadedPicks>[2]>) =>
    unloadedPicks(loaded, new Set(ids), { ...nothing, ...waiting });

  it("counts a pick whose set failed or is loading, also one with only a set name in its id", () => {
    const sets = [{ setId: "sv2", setName: "Two Sets" }];
    expect(count(["sv2-1", "Two Sets-9", "sv1-2"], { sets })).toBe(2);
  });

  it("counts a pick whose single wanted card has no result", () => {
    expect(count(["sv9-7"], { cards: ["sv9-7"] })).toBe(1);
  });

  it("counts every pick not listed while the set list is missing", () => {
    expect(count(["sv2-1", "sv1-2"], { setListMissing: true })).toBe(1);
  });

  it("leaves out a pick gone from a loaded set, and counts nothing without picks", () => {
    expect(count(["sv1-1"], { sets: [{ setId: "sv2", setName: "Two" }] })).toBe(0);
    expect(count([], { setListMissing: true })).toBe(0);
  });

  it("marks the budget as partial, on screen and in the copied text", () => {
    expect(budgetLine(100, 80, true)).toBe("at most $20.00 left of $100.00");
    expect(budgetLine(100, 120, true)).toBe("at least $20.00 over the $100.00 budget");
    const text = shoppingText(loaded, new Set(["sv2-1"]), 100, ["1 set"], loaded, 1);
    expect(text).toContain("1 pick not loaded, not in the total");
    expect(text).toContain("Budget: at most $100.00 left of $100.00");
  });
});

const entry = (cardId: string, price: number | null, name = cardId): ShoppingEntry => ({
  cardId,
  name,
  setName: "Set",
  collectorNumber: "1",
  finish: "normal",
  price,
});

const list = buildShopping([
  entry("a", 1.1),
  entry("b", null),
  entry("c", 20),
  entry("a", 99),
  entry("d", 2.2),
]);

describe("filtering single wanted cards", () => {
  const singles: ShoppingEntry[] = [
    { ...entry("base1-4", 300, "Charizard"), rarity: "Rare Holo" },
    { ...entry("swsh3-20", 12.5, "Charizard VMAX"), rarity: "Rare" },
    entry("base1-9", 5, "Unknown rarity"),
  ];
  const ids = (list: ShoppingEntry[]) => list.map((e) => e.cardId);

  it("keeps everything with no filter", () => {
    expect(filterSingles(singles, { setId: null, rarities: [] })).toEqual(singles);
  });

  it("drops a single from another set from the list, the total and the copied text", () => {
    const shown = buildShopping(filterSingles(singles, { setId: "base1", rarities: [] }));
    expect(ids(shown.priced)).toEqual(["base1-4", "base1-9"]);
    expect(shown.total).toBe(305);
    expect(shoppingText(shown, new Set(), null)).not.toContain("Charizard VMAX");
  });

  it("drops a single of another or unknown rarity", () => {
    const shown = buildShopping(filterSingles(singles, { setId: null, rarities: ["Rare Holo"] }));
    expect(ids(shown.priced)).toEqual(["base1-4"]);
    expect(shown.total).toBe(300);
    expect(shoppingText(shown, new Set(), null)).not.toContain("Unknown rarity");
  });
});

describe("filter options with single wanted cards", () => {
  const singles: ShoppingEntry[] = [
    { ...entry("swsh3-20", 12.5), setName: "Darkness Ablaze", rarity: "Rare Holo VMAX" },
    { ...entry("swsh3-21", 1), setName: "Darkness Ablaze", rarity: "Rare Holo VMAX" },
    { ...entry("base1-4", 300), setName: "Base", rarity: "Rare Holo" },
    entry("base1-9", 5),
  ];

  it("adds each other set once, after the listed ones", () => {
    expect(withSingleSets([{ setId: "base1", setName: "Base" }], singles)).toEqual([
      { setId: "base1", setName: "Base" },
      { setId: "swsh3", setName: "Darkness Ablaze" },
    ]);
  });

  it("adds each rarity once, within the chosen set", () => {
    expect(withSingleRarities(["Rare Holo"], singles, null)).toEqual(["Rare Holo", "Rare Holo VMAX"]);
    expect(withSingleRarities(["Common"], singles, "base1")).toEqual(["Common", "Rare Holo"]);
  });
});

describe("rarities only single wanted cards have", () => {
  const singles: ShoppingEntry[] = [
    { ...entry("swsh3-20", 12.5), rarity: "Rare Holo VMAX" },
    { ...entry("base1-4", 300), rarity: "Rare Holo" },
    entry("base1-9", 5),
  ];

  it("picks out a rarity no set card has", () => {
    expect(singleOnlyRarities(["Rare Holo VMAX"], ["Rare Holo"], singles)).toEqual(["Rare Holo VMAX"]);
  });

  it("keeps a rarity a set card shares, also in a mixed pick", () => {
    expect(singleOnlyRarities(["Rare Holo", "Rare Holo VMAX"], ["Rare Holo"], singles)).toEqual([
      "Rare Holo VMAX",
    ]);
  });

  it("keeps a rarity no single wanted card has", () => {
    expect(singleOnlyRarities(["Common"], [], singles)).toEqual([]);
    expect(singleOnlyRarities(["Rare Holo VMAX"], [], [])).toEqual([]);
  });
});

describe("the header's wanted-cards line", () => {
  const of = (...entries: ShoppingEntry[]) => buildShopping(entries);

  it("counts and prices the wanted cards", () => {
    const shown = of(entry("a", 30), entry("b", 10), entry("c", 2.1));
    expect(wantedLine(shown, 0, 0, "plus ")).toBe("plus 3 wanted cards · $42.10");
    expect(wantedLine(of(entry("a", 5)), 0, 0)).toBe("1 wanted card · $5.00");
  });

  it("counts unpriced cards apart and never shows $0.00", () => {
    expect(wantedLine(of(entry("a", 5), entry("b", null)), 0, 0)).toBe("2 wanted cards · $5.00 · 1 unpriced");
    expect(wantedLine(of(entry("b", null)), 0, 0)).toBe("1 wanted card · 1 unpriced");
  });

  it("says the sum is partial while cards resolve or have failed", () => {
    expect(wantedLine(of(entry("a", 5)), 2, 0, "plus ")).toBe(
      "plus 1 wanted card · $5.00 so far · 2 more still loading",
    );
    expect(wantedLine(of(entry("a", 5)), 0, 1)).toBe(
      "1 wanted card · $5.00 so far · 1 more could not be loaded",
    );
    expect(wantedLine(of(), 2, 1, "plus ")).toBe(
      "plus wanted cards: 2 still loading · 1 could not be loaded",
    );
  });

  it("says nothing when no wanted card counts", () => {
    expect(wantedLine(of(), 0, 0, "plus ")).toBeNull();
  });
});

describe("shopping list", () => {
  it("sorts by price high to low, counts a repeated card once and keeps unpriced apart", () => {
    expect(list.priced.map((e) => e.cardId)).toEqual(["c", "d", "a"]);
    expect(list.unpriced.map((e) => e.cardId)).toEqual(["b"]);
    expect(list.total).toBe(23.3);
  });

  it("adds up only ticked, priced cards", () => {
    expect(pickedTotal(list, new Set(["a", "d", "b"]))).toEqual({ count: 2, total: 3.3 });
  });

  it("keeps a pick a filter hides in the copied total, as on screen", () => {
    const shown = buildShopping([entry("d", 2.2)]);
    // "gone" is ticked but listed nowhere any more: it counts for nothing.
    const text = shoppingText(shown, new Set(["c", "d", "gone"]), 25, [], list);
    expect(text).toContain("Total: $2.20 for 1 priced card");
    expect(text).toContain("Picked: 2 cards, $22.20 (1 hidden by filters)");
    expect(text).toContain("Budget: $2.80 left of $25.00");
  });

  it("names each pick a filter hides, and writes no block when none is hidden", () => {
    const shown = buildShopping([entry("d", 2.2)]);
    const text = shoppingText(shown, new Set(["c", "d", "gone"]), null, [], list);
    expect(text).toContain("\n\nPicked, hidden by filters:\nc #1 - $20.00 · Set");
    expect(text.match(/^d #1/gm)).toHaveLength(1);
    expect(shoppingText(list, new Set(["c", "d"]), null)).not.toContain("Picked, hidden by filters");
  });

  it("says what is left of a budget, or how far over", () => {
    expect(budgetLine(30, 20)).toBe("$10.00 left of $30.00");
    expect(budgetLine(15, 20)).toBe("$5.00 over the $15.00 budget");
  });

  it("writes a zero amount as dollars, never as unavailable", () => {
    expect(budgetLine(20, 20)).toBe("$0.00 left of $20.00");
    expect(budgetLine(0, 0)).toBe("$0.00 left of $0.00");
    expect(shoppingText(buildShopping([entry("b", null)]), new Set(), null)).toContain(
      "Total: $0.00 for 0 priced cards",
    );
  });

  it("reads a typed dollar amount and refuses anything else", () => {
    expect(parseBudget(" $1,000.50 ")).toBe(1000.5);
    expect(parseBudget("150")).toBe(150);
    for (const bad of ["", "abc", "-5", "1,5", "1.234"]) expect(parseBudget(bad)).toBeNull();
  });

  it("copies prices, the total, the unpriced count, the picks and the budget", () => {
    expect(shoppingText(list, new Set(["c"]), 25, ["1 set"])).toBe(
      [
        "Shopping list",
        "",
        "c #1 - $20.00 · Set",
        "d #1 - $2.20 · Set",
        "a #1 - $1.10 · Set",
        "",
        "Unpriced (1), not in the total:",
        "b #1 - unpriced · Set",
        "",
        "Total: $23.30 for 3 priced cards",
        "Picked: 1 card, $20.00",
        "Budget: $5.00 left of $25.00",
        "",
        "Not included: 1 set could not be loaded",
      ].join("\n"),
    );
  });
});
