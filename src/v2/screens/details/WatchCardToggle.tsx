import { useState } from "react";
import { Chip } from "../../primitives/index.ts";
import { useRepositories } from "../../../app/contexts.tsx";
import {
  isWatchFull,
  isWatching,
  MAX_WATCHED,
  readPriceWatch,
  unwatchCard,
  watchCard,
  writePriceWatch,
} from "../../../storage/priceWatch.ts";
import { pushWatchedCards } from "../../../services/priceWatch.ts";
import styles from "./CardDetailsScreen.module.css";

const OFF = "+ Watch";
const ON = "✓ Watching";
const FULL = "List full";

/**
 * "Watch": keep an eye on one card's price (#405, slice 1 #433). The list is
 * device-local (storage/priceWatch.ts); each change is also sent to the server,
 * whose daily job records the watched cards' prices from then on.
 *
 * The push is best-effort and silent: no token, offline or refused leaves the
 * device list as the truth, and the next change sends the whole list again.
 * Never a toast, never an error panel.
 *
 * All three labels occupy one cell and only one is visible, so the button keeps
 * its width and nothing beside it moves when tapped.
 */
export function WatchCardToggle({
  cardId,
  onChange,
}: {
  cardId: string;
  /** Called with the stored state after a change, so the screen can show the card's price history. */
  onChange?: (watching: boolean) => void;
}) {
  const repo = useRepositories();
  const [state, setState] = useState(() => readPriceWatch());
  const [lastCardId, setLastCardId] = useState(cardId);
  if (lastCardId !== cardId) {
    setLastCardId(cardId);
    setState(readPriceWatch());
  }

  const watching = isWatching(state, cardId);
  const full = !watching && isWatchFull(state);
  const shown = watching ? ON : full ? FULL : OFF;

  const flip = () => {
    const current = readPriceWatch();
    const next = isWatching(current, cardId) ? unwatchCard(current, cardId) : watchCard(current, cardId);
    if (next === current) {
      setState(current);
      return;
    }
    // A write that fails leaves the button saying what is actually stored.
    if (!writePriceWatch(next)) return;
    setState(next);
    onChange?.(isWatching(next, cardId));
    void pushWatchedCards(repo.getSyncSettings().token, next.cards);
  };

  return (
    <Chip
      onPress={flip}
      pressed={watching}
      disabled={full}
      tone={watching ? "accent" : "default"}
      label={full ? `Watch list full (${MAX_WATCHED} cards)` : shown}
    >
      <span className={styles.wantLabel}>
        {[OFF, ON, FULL].map((text) => (
          <span key={text} className={text === shown ? undefined : styles.wantHidden}>
            {text}
          </span>
        ))}
      </span>
    </Chip>
  );
}
