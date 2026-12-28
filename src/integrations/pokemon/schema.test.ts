import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CardListResponseSchema, CardResponseSchema, CardSchema, SetListResponseSchema } from "./schema.ts";
import { MOCK_CARDS } from "./fixtures.ts";

describe("CardSchema", () => {
  it("accepts a realistic card with pricing", () => {
    const parsed = CardSchema.safeParse(MOCK_CARDS[0]);
    expect(parsed.success).toBe(true);
  });

  it("accepts null price points", () => {
    const card = {
      id: "x-1",
      name: "Test",
      set: { id: "x", name: "X" },
      tcgplayer: { updatedAt: "2026/01/01", prices: { holofoil: { market: null, low: 1 } } },
    };
    expect(CardSchema.safeParse(card).success).toBe(true);
  });

  it("rejects a card without an id", () => {
    const bad = { name: "No id", set: { id: "x", name: "X" } };
    expect(CardSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects a card without a set", () => {
    expect(CardSchema.safeParse({ id: "1", name: "X" }).success).toBe(false);
  });
});

describe("CardListResponseSchema", () => {
  it("parses a wrapped list", () => {
    const parsed = CardListResponseSchema.safeParse({ data: MOCK_CARDS, totalCount: MOCK_CARDS.length });
    expect(parsed.success).toBe(true);
  });

  it("rejects a non-array data field", () => {
    expect(CardListResponseSchema.safeParse({ data: "nope" }).success).toBe(false);
  });
});

/*
 * Real pokemontcg.io responses, recorded 2026-12-14 (the zod 3 → 4 move).
 * `expected-parsed.json` is what the schemas produced under zod 3, so any
 * change in what a zod upgrade keeps, drops or fills in fails here. The raw
 * responses carry fields the schemas do not declare (hp, attacks, legalities…):
 * those must keep being tolerated and stripped, never rejected.
 */
// Vitest runs from the repo root; jsdom's `import.meta.url` is not a file URL.
const RECORDED = "src/integrations/pokemon/__fixtures__/recorded";
const recorded = (file: string): unknown => JSON.parse(readFileSync(`${RECORDED}/${file}`, "utf8"));
const expected = recorded("expected-parsed.json") as Record<string, unknown>;

describe("recorded pokemontcg.io responses", () => {
  it.each([
    ["card", CardResponseSchema, "card-sv3pt5-6.json"],
    ["search", CardListResponseSchema, "search-charizard-sv3pt5.json"],
    ["sets", SetListResponseSchema, "sets-latest-3.json"],
  ] as const)("%s parses to exactly the recorded shape", (key, schema, file) => {
    const parsed = schema.safeParse(recorded(file));
    expect(parsed.success).toBe(true);
    expect(parsed.data).toStrictEqual(expected[key]);
  });

  it("tolerates and strips fields the schema does not declare", () => {
    const raw = recorded("card-sv3pt5-6.json") as { data: Record<string, unknown> };
    expect(raw.data.attacks).toBeDefined();
    const parsed = CardResponseSchema.parse(raw);
    expect(parsed.data).not.toHaveProperty("attacks");
    expect(parsed.data).not.toHaveProperty("hp");
    expect(parsed.data.set).not.toHaveProperty("legalities");
  });

  it("does not fill in absent optional fields", () => {
    const parsed = CardSchema.parse({ id: "x-1", name: "Bare", set: { id: "x", name: "X" } });
    expect(parsed).toStrictEqual({ id: "x-1", name: "Bare", set: { id: "x", name: "X" } });
  });

  it("reports failures with a path to the bad field", () => {
    const parsed = CardListResponseSchema.safeParse({
      data: [{ id: 1, name: "X", set: { id: "x", name: "X" } }],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["data", 0, "id"]);
  });
});
