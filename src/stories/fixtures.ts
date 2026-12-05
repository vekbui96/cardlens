import type { PokemonCardSummary, CardPriceResult } from "../models/cards.ts";
import type { BinderPage, BinderSlot, CardSlot } from "../models/binderLayout.ts";

/**
 * Synthetic sample data for Storybook. Never imported by the app.
 *
 * The names are invented and the art is an inline SVG, so a story renders the
 * same offline as on, never asks a catalog or the image CDN for anything, and
 * never shows a real card someone could mistake for a price quote.
 */

/** A card-shaped SVG as a data URI: a coloured face, a frame and the name. */
export function cardArt(name: string, hue: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 245 342">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="hsl(${hue} 70% 62%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 60% 38%)"/>
</linearGradient></defs>
<rect width="245" height="342" rx="12" fill="hsl(48 90% 60%)"/>
<rect x="10" y="10" width="225" height="322" rx="8" fill="url(#g)"/>
<rect x="22" y="44" width="201" height="140" rx="4" fill="hsl(${hue} 40% 88%)"/>
<circle cx="122" cy="114" r="44" fill="hsl(${hue} 70% 50%)"/>
<text x="22" y="34" font-family="sans-serif" font-size="18" font-weight="700" fill="hsl(0 0% 10%)">${escapeXml(name)}</text>
<rect x="22" y="200" width="201" height="110" rx="4" fill="hsl(0 0% 100% / 0.55)"/>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A URL that can never load, for the broken-image / fallback states. */
export const BROKEN_IMAGE = "data:image/png;base64,AAAA";

const NAMES = [
  "Emberkit",
  "Tidepup",
  "Sproutle",
  "Voltmouse",
  "Pebbleback",
  "Gustwing",
  "Frostfang",
  "Duskmoth",
  "Glimmerfin",
  "Thornboar",
  "Lumicub",
  "Cindermane",
  "Mistral",
  "Quartzling",
  "Bramblesnout",
  "Starlight Drake",
];

export const SAMPLE_CARDS: PokemonCardSummary[] = NAMES.map((name, i) => ({
  id: `demo-${i + 1}`,
  name,
  setName: "Storybook Sampler",
  setCode: "SBS",
  collectorNumber: String(i + 1),
  rarity: i % 5 === 0 ? "Rare Holo" : i % 3 === 0 ? "Uncommon" : "Common",
  imageSmall: cardArt(name, (i * 37) % 360),
  imageLarge: cardArt(name, (i * 37) % 360),
  marketPrice: i % 4 === 3 ? undefined : Math.round((0.25 + i * 1.73) * 100) / 100,
  variants: { normal: true, reverseHolofoil: i % 2 === 0, holofoil: i % 5 === 0 },
}));

export const SAMPLE_CARD = SAMPLE_CARDS[0]!;

export function cardSlot(i: number, extra: Partial<CardSlot> = {}): CardSlot {
  const card = SAMPLE_CARDS[i % SAMPLE_CARDS.length]!;
  return {
    kind: "card",
    cardId: card.id,
    finish: "normal",
    name: card.name,
    imageSmall: card.imageSmall,
    collectorNumber: card.collectorNumber,
    ...extra,
  };
}

/** A page with the given pockets filled; the rest stay empty, as real pages do. */
export function samplePage(
  filled: number[],
  extra: (i: number) => Partial<CardSlot> = () => ({}),
): BinderPage {
  const slots: Record<number, BinderSlot> = {};
  for (const i of filled) slots[i] = cardSlot(i, extra(i));
  return { slots };
}

/** Owned = every third card is still wanted. */
export const ownsMost = (slot: BinderSlot): boolean =>
  slot.kind === "image" || Number(slot.cardId.replace("demo-", "")) % 3 !== 0;

export const priceForSlot = (slot: BinderSlot): number | undefined => {
  if (slot.kind !== "card") return undefined;
  const card = SAMPLE_CARDS.find((c) => c.id === slot.cardId);
  return card?.marketPrice;
};

export const SAMPLE_PRICES: CardPriceResult = {
  currency: "USD",
  marketPrice: 12.48,
  lowPrice: 8.1,
  midPrice: 11.95,
  highPrice: 24.99,
  directLowPrice: 10.5,
  lastUpdated: "2026-12-01T00:00:00Z",
  source: "Sample data",
  headlineFinish: "holofoil",
  variants: {
    holofoil: { market: 12.48, low: 8.1, mid: 11.95, high: 24.99 },
    reverseHolofoil: { market: 3.2, low: 2.0, mid: 3.0, high: 6.5 },
    normal: { market: 0.9, low: 0.4, mid: 0.85, high: 2.0 },
  },
};

/** Collection timestamps: a few printings a week over the last ~4 months. */
export function sampleStamps(now = Date.UTC(2026, 11, 1)): number[] {
  const day = 86_400_000;
  const out: number[] = [];
  for (let d = 120; d >= 0; d--) {
    const n = (d * 7) % 5 === 0 ? 3 : d % 4 === 0 ? 1 : 0;
    for (let k = 0; k < n; k++) out.push(now - d * day + k * 1000);
  }
  return out;
}

/** A no-op for handlers a story does not care about. */
export const noop = (): void => {};
