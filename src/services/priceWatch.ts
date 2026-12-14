import { companionBase } from "./companionApi.ts";
import { fetchJson } from "./http.ts";
import { parsePriceWatchBody, type PriceWatchBody } from "../models/priceWatch.ts";

export type { PriceDay, PriceWatchBody } from "../models/priceWatch.ts";

/**
 * The price-watch routes (#433), behind the sync token. Wire shape and route
 * docs: models/priceWatch.ts.
 */
const PATH = "/value-history/watch";

/**
 * Tell the server which cards to record. Resolves true when it took the list,
 * false for anything else (no token, offline, refused). Never throws: a failed
 * push is retried by the next change, and the device list stays the truth.
 */
export async function pushWatchedCards(token: string, cardIds: string[]): Promise<boolean> {
  if (!token) return false;
  try {
    const raw = await fetchJson(`${companionBase()}${PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ watched: cardIds }),
      timeoutMs: 15_000,
    });
    return parsePriceWatchBody(raw) !== null;
  } catch {
    return false;
  }
}

/**
 * The recorded prices (slice 3 draws them). Null when the answer is not a shape
 * this build knows; throws the http.ts errors otherwise, for a query to handle.
 */
export async function fetchPriceWatch(token: string, signal?: AbortSignal): Promise<PriceWatchBody | null> {
  const raw = await fetchJson(`${companionBase()}${PATH}`, {
    headers: { authorization: `Bearer ${token}` },
    timeoutMs: 15_000,
    ...(signal ? { signal } : {}),
  });
  return parsePriceWatchBody(raw);
}
