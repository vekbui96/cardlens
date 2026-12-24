import { useCallback, useEffect, useState } from "react";
import { screenToPath } from "../../../app/screenUrl.ts";
import { useWatchedCard } from "../../../hooks/useWatchedCard.ts";
import { movedCount, movedLine, type WatchChange } from "../../../models/watchMovement.ts";
import { readPriceWatch } from "../../../storage/priceWatch.ts";
import { Card, Stack } from "../../primitives/index.ts";
import homeStyles from "../home/Home.module.css";

/** Cards looked up at once; most are cached from the screens they were watched on. */
const CONCURRENT = 4;

/**
 * Home's one row for the price watch (#434): shown only when a watched card
 * moved at least the threshold in either direction over 7 or 30 days, and it
 * opens the Watch list. Nothing watched, or nothing moved: nothing at all, so
 * it never takes room on a quiet day. In the app only, never pushed.
 */
export function WatchMovedRow() {
  const [watch] = useState(readPriceWatch);
  const [changes, setChanges] = useState<Record<string, WatchChange>>({});
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());

  const onReport = useCallback((cardId: string, done: boolean, change: WatchChange) => {
    setChanges((prev) =>
      JSON.stringify(prev[cardId]) === JSON.stringify(change) ? prev : { ...prev, [cardId]: change },
    );
    if (done) setSettled((prev) => (prev.has(cardId) ? prev : new Set(prev).add(cardId)));
  }, []);

  if (watch.cards.length === 0) return null;
  const reach = settled.size + CONCURRENT;
  const count = movedCount(Object.values(changes), watch.threshold);
  const line = movedLine(count, watch.threshold);

  return (
    <>
      {watch.cards.slice(0, reach).map((cardId) => (
        <Probe key={cardId} cardId={cardId} onReport={onReport} />
      ))}
      {count > 0 ? (
        <Card
          href={`#${screenToPath({ name: "watchlist" })}`}
          label={`Watch list: ${line}`}
          className={homeStyles.tile}
          pad={4}
        >
          <Stack gap={1}>
            <span className={homeStyles.resumeName}>Watch list</span>
            <span className={homeStyles.resumeMeta}>{line}</span>
          </Stack>
        </Card>
      ) : null}
    </>
  );
}

/** Loads one watched card and reports its change; draws nothing. */
function Probe({
  cardId,
  onReport,
}: {
  cardId: string;
  onReport: (cardId: string, done: boolean, change: WatchChange) => void;
}) {
  const watched = useWatchedCard(cardId);
  const done = !watched.loading;
  const { pct7, pct30 } = watched.change;
  useEffect(() => {
    onReport(cardId, done, {
      ...(pct7 !== undefined ? { pct7 } : {}),
      ...(pct30 !== undefined ? { pct30 } : {}),
    });
  }, [cardId, done, pct7, pct30, onReport]);
  return null;
}
