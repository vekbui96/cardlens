import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useRepositories } from "../app/contexts.tsx";
import { fetchPriceWatch } from "../services/priceWatch.ts";
import type { PriceDay } from "../models/priceWatch.ts";

/**
 * The recorded daily prices of one watched card (#435), read from slice 1's
 * `GET /api/value-history/watch`.
 *
 * - `off`: no sync token on this device, so the server cannot be asked.
 * - `loading`: the request is in flight.
 * - `error`: the read failed or came back in a shape this build does not know;
 *   the panel offers Retry and the rest of card details is unaffected.
 * - `ready`: the card's days, possibly none.
 *
 * Nothing is asked until `enabled` (the card is watched). The body holds every
 * watched card, so one request is shared by every card viewed in five minutes.
 */
export type PriceHistoryState =
  | { status: "off" }
  | { status: "loading" }
  | { status: "error"; retrying: boolean; retry: () => void }
  | { status: "ready"; days: PriceDay[] };

export function usePriceHistory(cardId: string, enabled: boolean): PriceHistoryState {
  const repo = useRepositories();
  const [token] = useState(() => repo.getSyncSettings().token);

  const query = useQuery({
    queryKey: ["price-watch", token],
    enabled: enabled && Boolean(token),
    staleTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const body = await fetchPriceWatch(token, signal);
      if (body === null) throw new Error("price-watch: unknown shape");
      return body;
    },
  });

  if (!token) return { status: "off" };
  if (query.isError)
    return { status: "error", retrying: query.isFetching, retry: () => void query.refetch() };
  if (query.isPending) return { status: "loading" };
  return { status: "ready", days: query.data.cards[cardId] ?? [] };
}
