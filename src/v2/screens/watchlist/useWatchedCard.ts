import { useCardDetails } from "../../../hooks/useCardDetails.ts";
import { useSetPrintings } from "../../../hooks/useSetPrintings.ts";
import { catalogPrice, catalogPriceIndex } from "../../../models/catalogPrice.ts";
import { printingEur, printingPrice } from "../../../models/printingIndex.ts";
import { watchChange, type WatchChange } from "../../../models/watchMovement.ts";
import { setIdFromCardId } from "../../../utils/cardId.ts";
import { printingsOf } from "../details/printings.ts";

export interface WatchedCard {
  name: string | undefined;
  setName: string;
  number: string;
  imageSmall: string | undefined;
  /** Cheapest priced printing in USD; undefined when none is priced (or not yet known). */
  price: number | undefined;
  change: WatchChange;
  /** Still fetching the card or its set's printings. */
  loading: boolean;
  /** The card itself would not load. */
  failed: boolean;
  retry: () => void;
}

/**
 * One watched card: its name, USD price and 7 and 30 day change. The cheapest
 * priced printing is the one shown, from the same two price sources card
 * details uses; its EUR averages give the percents. Cached set requests are
 * shared with every other screen, so most cards cost nothing.
 */
export function useWatchedCard(cardId: string): WatchedCard {
  const details = useCardDetails(cardId);
  const card = details.data;
  const setName = card?.setName ?? "";
  const number = card?.collectorNumber ?? "";
  const printings = useSetPrintings(setIdFromCardId(cardId), setName, Boolean(setName));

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
  return {
    name: card?.name,
    setName,
    number,
    imageSmall: card?.imageSmall,
    price,
    change: watchChange(printingEur(printings.index, number, finish)),
    loading: card ? price === undefined && printings.isLoading : !details.isError,
    failed: !card && details.isError,
    retry: () => void details.refetch(),
  };
}
