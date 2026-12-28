import { useCallback, useEffect, useState } from "react";
import { screenToPath } from "../../../app/screenUrl.ts";
import { useWatchedCard } from "../../../hooks/useWatchedCard.ts";
import { formatPct } from "../../../models/movement.ts";
import {
  MAX_THRESHOLD,
  MIN_THRESHOLD,
  readPriceWatch,
  setThreshold,
  writePriceWatch,
} from "../../../storage/priceWatch.ts";
import { formatPrice } from "../../../utils/format.ts";
import { Card, CardArt, Chip, Field, Money, Panel, Stack, UNPRICED } from "../../primitives/index.ts";
import styles from "./watchlist.module.css";

/** Cards looked up at once; the rest wait their turn so 50 cards are not 50 requests at once. */
const CONCURRENT = 4;

const NO_FIGURE = "—";

/**
 * The Watch list (#405, slice 2 #434): each watched card with its USD price (or
 * "Unpriced") and its 7 and 30 day change as a percent only, plus the one
 * percent that decides when Home mentions a move. Device-local: the list and the
 * threshold are slice 1's store, read once per visit.
 */
export function WatchListScreen() {
  const [state, setState] = useState(readPriceWatch);
  const [text, setText] = useState(() => String(state.threshold));
  const [done, setDone] = useState<ReadonlySet<string>>(() => new Set());
  const onDone = useCallback(
    (cardId: string) => setDone((prev) => (prev.has(cardId) ? prev : new Set(prev).add(cardId))),
    [],
  );
  const reach = done.size + CONCURRENT;

  const onType = (value: string) => {
    const digits = value.replace(/\D/g, "").slice(0, 3);
    setText(digits);
    const whole = Number(digits);
    if (digits === "" || whole < MIN_THRESHOLD || whole > MAX_THRESHOLD) return;
    const next = setThreshold(state, whole);
    setState(next);
    writePriceWatch(next);
  };

  return (
    <Stack gap={5}>
      <header>
        <h1 className={styles.title}>Watch list</h1>
        <p className={styles.meta}>
          Price moves for the cards you watch. Change is shown as a percent, never an amount.
        </p>
      </header>

      <Panel title="Alert threshold" headingLevel={2}>
        <div className={styles.threshold}>
          <label htmlFor="watch-threshold" className={styles.thresholdLabel}>
            Watch list threshold
          </label>
          <Field
            id="watch-threshold"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            className={styles.thresholdInput}
            value={text}
            onChange={(e) => onType(e.target.value)}
            onBlur={() => setText(String(state.threshold))}
            aria-describedby="watch-threshold-hint"
          />
          <span aria-hidden="true">%</span>
        </div>
        <p id="watch-threshold-hint" className={styles.meta}>
          Home mentions a watched card once it moves this much, up or down, over 7 or 30 days. Whole percent,{" "}
          {MIN_THRESHOLD} to {MAX_THRESHOLD}. Only shown in the app, never sent to you.
        </p>
      </Panel>

      {state.cards.length === 0 ? (
        <Panel title="Nothing watched yet" headingLevel={2}>
          <Stack gap={2}>
            <p className={styles.meta}>
              Open a card and tap + Watch on its details page. Its price and its 7 and 30 day change will show
              up here.
            </p>
            <a className={styles.goalLink} href={`#${screenToPath({ name: "results", query: "" })}`}>
              Search for a card
            </a>
          </Stack>
        </Panel>
      ) : (
        <Panel
          title="Watched cards"
          headingLevel={2}
          aside={<span className={styles.meta}>{state.cards.length} watched</span>}
        >
          <ul className={styles.list}>
            {state.cards.map((cardId, i) => (
              <li key={cardId}>{i < reach ? <WatchedRow cardId={cardId} onDone={onDone} /> : null}</li>
            ))}
          </ul>
        </Panel>
      )}
    </Stack>
  );
}

function changeText(value: number | undefined): string {
  return value === undefined ? NO_FIGURE : formatPct(value);
}

function WatchedRow({ cardId, onDone }: { cardId: string; onDone: (cardId: string) => void }) {
  const watched = useWatchedCard(cardId);
  const settled = !watched.loading;
  useEffect(() => {
    if (settled) onDone(cardId);
  }, [settled, cardId, onDone]);

  if (watched.failed) {
    return (
      <Card pad={2} label={`${cardId}, could not load`}>
        <div className={styles.failedRow}>
          <span className={styles.detail}>Could not load {cardId}.</span>
          <Chip onPress={watched.retry} label={`Retry ${cardId}`}>
            Retry
          </Chip>
        </div>
      </Card>
    );
  }

  const name = watched.name ?? cardId;
  const detail = watched.name ? `${watched.setName} · #${watched.number}` : "Loading…";
  const { pct7, pct30 } = watched.change;
  return (
    <Card
      href={`#${screenToPath({ name: "details", cardId })}`}
      pad={2}
      label={`${name}, ${detail}${watched.loading ? "" : `, ${formatPrice(watched.price ?? null)}, 7 days ${changeText(pct7)}, 30 days ${changeText(pct30)}`}`}
    >
      <div className={styles.row}>
        <span className={styles.art}>
          <CardArt src={watched.imageSmall} name={name} detail="tile" decorative />
        </span>
        <span className={styles.text}>
          <span className={styles.name}>{name}</span>
          <span className={styles.detail}>{detail}</span>
          {watched.loading ? null : (
            <span className={styles.changes}>
              <span className={styles.change}>7 days {changeText(pct7)}</span>
              <span className={styles.change}>30 days {changeText(pct30)}</span>
            </span>
          )}
        </span>
        <span className={styles.price}>
          <Money value={watched.price} loading={watched.loading} absentLabel={UNPRICED} />
        </span>
      </div>
    </Card>
  );
}
