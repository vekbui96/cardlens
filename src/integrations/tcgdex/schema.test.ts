import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TcgdexCardSchema, TcgdexSetListSchema, TcgdexSetSchema } from "./schema.ts";
import { toPrintings } from "./client.ts";

/*
 * Real TCGdex v2 responses, recorded 2026-12-14 (the zod 3 → 4 move). The set
 * list and the set's card list are trimmed to a few entries; everything else is
 * as served. `expected-parsed.json` is what the schemas produced under zod 3, so
 * a zod upgrade that keeps, drops or fills in anything differently fails here.
 */
// Vitest runs from the repo root; jsdom's `import.meta.url` is not a file URL.
const RECORDED = "src/integrations/tcgdex/__fixtures__/recorded";
const recorded = (file: string): unknown => JSON.parse(readFileSync(`${RECORDED}/${file}`, "utf8"));
const expected = recorded("expected-parsed.json") as Record<string, unknown>;

describe("recorded TCGdex responses", () => {
  it.each([
    ["sets", TcgdexSetListSchema, "sets-trimmed.json"],
    ["set", TcgdexSetSchema, "set-sv03.5-trimmed.json"],
    ["card-sv03.5-006", TcgdexCardSchema, "card-sv03.5-006.json"],
    ["card-sv08.5-001", TcgdexCardSchema, "card-sv08.5-001.json"],
    ["card-sm115-1", TcgdexCardSchema, "card-sm115-1.json"],
  ] as const)("%s parses to exactly the recorded shape", (key, schema, file) => {
    const parsed = schema.safeParse(recorded(file));
    expect(parsed.success).toBe(true);
    expect(parsed.data).toStrictEqual(expected[key]);
  });

  it("tolerates and strips undeclared fields, including on each variant", () => {
    const card = TcgdexCardSchema.parse(recorded("card-sv08.5-001.json"));
    expect(card).not.toHaveProperty("attacks");
    expect(card).not.toHaveProperty("set");
    for (const variant of card.variants_detailed ?? []) {
      expect(variant).not.toHaveProperty("pricing");
      expect(variant).not.toHaveProperty("thirdParty");
    }
  });

  it("keeps pattern foils and generated variants for the printings oracle", () => {
    const foils = toPrintings(TcgdexCardSchema.parse(recorded("card-sv08.5-001.json")));
    expect(foils.map((p) => p.foil).filter(Boolean)).toEqual(
      expect.arrayContaining(["pokeball", "masterball"]),
    );
    // A generated-only card keeps its single placeholder printing and its lone price.
    expect(toPrintings(TcgdexCardSchema.parse(recorded("card-sm115-1.json")))).toEqual([
      { type: "normal", price: 0.17, eur: { avg1: 0.05, avg7: 0.07, avg30: 0.06 } },
    ]);
  });

  it("rejects a set list that is not an array", () => {
    expect(TcgdexSetListSchema.safeParse({ data: [] }).success).toBe(false);
  });
});
