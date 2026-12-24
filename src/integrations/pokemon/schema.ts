import { z } from "zod/mini";

/**
 * Zod schemas for pokemontcg.io v2 responses. Deliberately lenient: unknown
 * fields are ignored, price points may be null, and finish keys are dynamic.
 * We validate what we consume and surface a typed error otherwise.
 *
 * Plain `z.object` strips undeclared keys, which is the tolerance we want: do
 * not swap in `z.looseObject` (keeps them, changing the parsed shape) or
 * `z.strictObject` (rejects them). Pinned by the recorded-response tests.
 *
 * `zod/mini` (functional API: `z.optional(x)`, not `x.optional()`) because this
 * ships in the eager bundle: same parser as `zod`, but tree-shakes. Measured
 * at the zod 4 move: main chunk 176 kB on zod 3, 212 kB on classic zod 4,
 * 144 kB on mini.
 */

const nullableNumber = z.optional(z.nullable(z.number()));

export const PricePointSchema = z.partial(
  z.object({
    low: nullableNumber,
    mid: nullableNumber,
    high: nullableNumber,
    market: nullableNumber,
    directLow: nullableNumber,
  }),
);
export type RawPricePoint = z.infer<typeof PricePointSchema>;

export const TcgplayerSchema = z.optional(
  z.object({
    url: z.optional(z.string()),
    updatedAt: z.optional(z.string()),
    // Finish keys are dynamic (normal, holofoil, reverseHolofoil, 1stEdition…).
    prices: z.optional(z.record(z.string(), z.nullable(PricePointSchema))),
  }),
);

export const CardMarketSchema = z.optional(
  z.object({
    url: z.optional(z.string()),
    updatedAt: z.optional(z.string()),
    prices: z.optional(z.record(z.string(), z.unknown())),
  }),
);

export const SetSchema = z.object({
  id: z.string(),
  name: z.string(),
  series: z.optional(z.string()),
  releaseDate: z.optional(z.string()),
  ptcgoCode: z.optional(z.string()),
  // The live API does send these on the embedded set, and the mock provider
  // builds its whole set list out of card.set — without them nothing under
  // mocks has a set size, so no bar and no completion tier can ever render.
  total: z.optional(z.number()),
  printedTotal: z.optional(z.number()),
});

export const CardSchema = z.object({
  id: z.string(),
  name: z.string(),
  supertype: z.optional(z.string()),
  subtypes: z.optional(z.array(z.string())),
  number: z.optional(z.string()),
  artist: z.optional(z.string()),
  rarity: z.optional(z.string()),
  nationalPokedexNumbers: z.optional(z.array(z.number())),
  set: SetSchema,
  images: z.optional(
    z.object({
      small: z.optional(z.string()),
      large: z.optional(z.string()),
    }),
  ),
  tcgplayer: TcgplayerSchema,
  cardmarket: CardMarketSchema,
});
export type RawCard = z.infer<typeof CardSchema>;

export const CardListResponseSchema = z.object({
  data: z.array(CardSchema),
  page: z.optional(z.number()),
  pageSize: z.optional(z.number()),
  count: z.optional(z.number()),
  totalCount: z.optional(z.number()),
});

export const CardResponseSchema = z.object({
  data: CardSchema,
});

/** The /sets endpoint returns richer set objects than the embedded card.set. */
export const SetListItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  series: z.optional(z.string()),
  releaseDate: z.optional(z.string()),
  total: z.optional(z.number()),
  printedTotal: z.optional(z.number()),
  ptcgoCode: z.optional(z.string()),
  images: z.optional(
    z.object({
      symbol: z.optional(z.string()),
      logo: z.optional(z.string()),
    }),
  ),
});
export type RawSet = z.infer<typeof SetListItemSchema>;

export const SetListResponseSchema = z.object({
  data: z.array(SetListItemSchema),
});
