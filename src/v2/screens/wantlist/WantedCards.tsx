import { useCallback, useEffect, useState } from "react";
import { screenToPath } from "../../../app/screenUrl.ts";
import { useCardDetails } from "../../../hooks/useCardDetails.ts";
import { useSetPrintings } from "../../../hooks/useSetPrintings.ts";
import { catalogPrice, catalogPriceIndex } from "../../../models/catalogPrice.ts";
import { printingPrice } from "../../../models/printingIndex.ts";
import { setIdFromCardId } from "../../../utils/cardId.ts";
import { formatPrice } from "../../../utils/format.ts";
import { Card, CardArt, Money, Panel, UNPRICED } from "../../primitives/index.ts";
import { printingsOf } from "../details/printings.ts";
import type { ShoppingEntry } from "./shopping.ts";
import styles from "./wantlist.module.css";

/** Cards looked up at once; most are already cached from the screen they were wanted on. */
const CONCURRENT = 4;

/**
 * Single cards the collector asked for ("Want" on card details), from any set,
 * collected or not. A card owned in any finish is left out (the goal itself is
 * kept, so it returns if the card is unmarked). Nothing at all when none remain.
 */
export function WantedCards({
  cardIds,
  onResolved,
  onRetryReady,
  onPending,
}: {
  cardIds: readonly string[];
  /** Told each card's name and cheapest price once they are known, or null if it would not load. */
  onResolved?: (cardId: string, entry: ShoppingEntry | null) => void;
  /** Handed the retry of a card that would not load. */
  onRetryReady?: (cardId: string, retry: () => void) => void;
  /** Told whether a card is being fetched, a retry included. */
  onPending?: (cardId: string, pending: boolean) => void;
}) {
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const onDone = useCallback((cardId: string) => {
    setDone((prev) => (prev.has(cardId) ? prev : new Set(prev).add(cardId)));
  }, []);
  if (cardIds.length === 0) return null;
  const reach = done.size + CONCURRENT;
  return (
    <Panel
      title="Wanted cards"
      headingLevel={2}
      aside={<span className={styles.meta}>{cardIds.length} wanted</span>}
    >
      <ul className={styles.list}>
        {cardIds.map((cardId, i) => (
          <li key={cardId}>
            {i < reach ? (
              <WantedRow
                cardId={cardId}
                onDone={onDone}
                onResolved={onResolved}
                onRetryReady={onRetryReady}
                onPending={onPending}
              />
            ) : (
              <span className={styles.skeleton} />
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function WantedRow({
  cardId,
  onDone,
  onResolved,
  onRetryReady,
  onPending,
}: {
  cardId: string;
  onDone: (cardId: string) => void;
  onResolved?: (cardId: string, entry: ShoppingEntry | null) => void;
  onRetryReady?: (cardId: string, retry: () => void) => void;
  onPending?: (cardId: string, pending: boolean) => void;
}) {
  const details = useCardDetails(cardId);
  const card = details.data;
  const setName = card?.setName ?? "";
  const number = card?.collectorNumber ?? "";
  const printings = useSetPrintings(setIdFromCardId(cardId), setName, Boolean(setName));

  const settled = Boolean(card) || details.isError;
  useEffect(() => {
    if (settled) onDone(cardId);
  }, [settled, cardId, onDone]);

  // The cheapest priced printing, from the same two sources card details uses.
  const catalog = catalogPriceIndex(card ? [card] : []);
  const finishes = card ? printingsOf(printings.index, number, card.variants).finishes : [];
  let price: number | undefined;
  let finish: string = finishes[0] ?? "normal";
  for (const f of finishes) {
    const found = printingPrice(printings.index, number, f) ?? catalogPrice(catalog, cardId, f);
    if (found !== undefined && (price === undefined || found < price)) {
      price = found;
      finish = f;
    }
  }
  const pending = card ? price === undefined && printings.isLoading : !details.isError;

  // Every render, so the registered retry always sees the current query.
  useEffect(() => {
    if (!card && details.isError) onRetryReady?.(cardId, () => void details.refetch());
  });
  useEffect(() => onPending?.(cardId, pending), [onPending, cardId, pending]);

  const cardName = card?.name;
  const rarity = card?.rarity;
  useEffect(() => {
    if (pending) return;
    onResolved?.(
      cardId,
      cardName === undefined
        ? null
        : { cardId, name: cardName, setName, collectorNumber: number, finish, price: price ?? null, rarity },
    );
  }, [onResolved, cardId, pending, cardName, setName, number, finish, price, rarity]);

  const name = card?.name ?? cardId;
  const detail = card
    ? `${card.setName} · #${number}`
    : details.isError
      ? "Could not load this card. Open it to retry."
      : "Loading…";

  return (
    <Card
      href={`#${screenToPath({ name: "details", cardId })}`}
      pad={2}
      label={`${name}, ${detail}${card && !pending ? `, ${formatPrice(price ?? null)}` : ""}`}
    >
      <div className={styles.row}>
        <span className={styles.art}>
          <CardArt src={card?.imageSmall} name={name} detail="tile" decorative />
        </span>
        <span className={styles.text}>
          <span className={styles.name}>{name}</span>
          <span className={styles.detail}>{detail}</span>
        </span>
        <span className={styles.price}>
          {card || !details.isError ? <Money value={price} loading={pending} absentLabel={UNPRICED} /> : null}
        </span>
      </div>
    </Card>
  );
}
