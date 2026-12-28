import { useEffect, useMemo, useRef } from "react";
import { ErrorNotice, Panel, Skeleton, Stack } from "../../primitives/index.ts";
import { graphGeometry } from "../../../models/history.ts";
import {
  buildPriceSeries,
  chooseFinish,
  lastRecorded,
  MIN_DAYS,
  type PricePoint,
  type PriceSeries,
  type RecordedPrice,
} from "../../../models/priceSeries.ts";
import { usePriceHistory, type PriceHistoryState } from "../../../hooks/usePriceHistory.ts";
import { canonicalFinish, finishLabel, type Finish } from "../../../models/finishes.ts";
import { formatUsd } from "../../../utils/format.ts";
import { CHART_BOX } from "../home/chart.ts";
import styles from "./CardDetailsScreen.module.css";

/** The market price card details shows above the panel, and its printing. */
export interface MarketPrice {
  finish: Finish;
  price: number;
}

/**
 * The price history of a watched card; mounted only while the card is watched.
 *
 * The server records by the same rule and from the same printings the market
 * price uses, so for one printing the two should agree. When they do not, this
 * device's copy of the set's prices is usually the older one: `onOutOfDate` is
 * called once, to fetch the server's. What still differs after that is a real
 * change since the day's recording.
 */
export function PriceHistoryPanel({
  cardId,
  market,
  onOutOfDate,
}: {
  cardId: string;
  market: MarketPrice | undefined;
  onOutOfDate: () => void;
}) {
  const state = usePriceHistory(cardId, true);

  const asked = useRef(false);
  const recorded =
    state.status === "ready" && market ? lastRecorded(state.days, canonicalFinish(market.finish)) : null;
  const differs = recorded !== null && market !== undefined && !samePrice(recorded.price, market.price);
  useEffect(() => {
    if (!differs || asked.current) return;
    asked.current = true;
    onOutOfDate();
  }, [differs, onOutOfDate]);

  return <PriceHistory state={state} market={market} />;
}

/**
 * Drawn from whatever the hook says, so every state renders in a test without a
 * server. Every state keeps the same rows: nothing below the panel moves.
 */
export function PriceHistory({ state, market }: { state: PriceHistoryState; market?: MarketPrice }) {
  const days = state.status === "ready" ? state.days : null;
  const wanted = market ? canonicalFinish(market.finish) : undefined;
  const series = useMemo(() => (days ? buildPriceSeries(days, wanted) : null), [days, wanted]);
  const last = useMemo(() => (days ? lastRecorded(days, chooseFinish(days, wanted)) : null), [days, wanted]);

  return (
    <Panel title="Price history" headingLevel={2}>
      <Stack gap={3}>
        {state.status === "off" ? (
          <p className={styles.historyNote}>
            Daily prices are kept on your CardLens server. Connect this device in Settings to see how this
            card&rsquo;s price has moved.
          </p>
        ) : state.status === "error" ? (
          <ErrorNotice
            stillWorks="The rest of this card is unaffected."
            busy={state.retrying}
            onRetry={state.retry}
          >
            The price history could not be loaded.
          </ErrorNotice>
        ) : (
          <>
            <Stack gap={1}>
              <div className={styles.historyPlot}>
                {state.status === "loading" ? (
                  <div className={styles.historySkeleton} role="status" aria-label="Loading price history">
                    <Skeleton height="100%" />
                  </div>
                ) : series ? (
                  <Chart series={series} />
                ) : (
                  <p className={styles.historyMessage}>
                    Prices are recorded once a day while you watch this card, and the line appears after two
                    days. {last ? "One day recorded so far." : "None recorded yet."}
                  </p>
                )}
              </div>
              {/* Said by the chart's own label too, so hidden from screen readers here. */}
              <div className={styles.historyDates} aria-hidden="true">
                <span>{series ? formatDay(series.points[0].day, series) : "\u00a0"}</span>
                <span>{series ? formatDay(series.latest.day, series) : ""}</span>
              </div>
            </Stack>
            <Stack gap={1}>
              {last ? (
                <p className={styles.historyReadout} aria-live="polite">
                  Last recorded: <span className={styles.historyAmount}>{formatUsd(last.price)}</span> on{" "}
                  {formatDay(last.day)} · {finishLabel(last.finish)}
                </p>
              ) : (
                // Reserves the readout's line so the panel keeps its height.
                <p className={styles.historyReadout} aria-hidden="true">
                  &nbsp;
                </p>
              )}
              <p className={styles.historyNote}>{note(last, market)}</p>
            </Stack>
          </>
        )}
      </Stack>
    </Panel>
  );
}

/** How the recorded price relates to the market price the screen shows above the panel. */
function note(last: RecordedPrice | null, market: MarketPrice | undefined): string {
  const days = last && last.count >= MIN_DAYS ? `${last.count} days recorded` : "";
  if (last && market && last.finish !== canonicalFinish(market.finish)) {
    return `${days ? `${days}. ` : ""}No line yet for ${finishLabel(market.finish)}, the printing priced above.`;
  }
  const how = days ? `${days}, once a day` : "Recorded once a day";
  return market ? `${how}, so this can differ from the market price above.` : `${how}.`;
}

/** The line, with its high and low beside it. The dates are the caller's row below. */
function Chart({ series }: { series: PriceSeries }) {
  // In cents: `graphGeometry` treats a range under 1 as 1, which would draw a
  // card that moved 40 cents as nearly flat and put its high below the label.
  const geom = graphGeometry(
    [
      { t: 0, total: cents(series.min) },
      { t: Math.max(1, series.span - 1), total: cents(series.max) },
    ],
    CHART_BOX,
  );
  const x = (p: PricePoint) => round(geom.x(p.index));
  const y = (price: number) => round(geom.y(cents(price)));
  const lines = series.segments
    .filter((s) => s.length > 1)
    .map((s) => s.map((p, i) => `${i === 0 ? "M" : "L"}${x(p)},${y(p.price)}`).join(" "));
  const alone = series.segments.filter((s) => s.length === 1).map((s) => s[0]);

  return (
    <div className={styles.historyChart}>
      <div className={styles.historyScale} aria-hidden="true">
        {geom.flat ? (
          <span className={styles.historyFlat}>
            No change
            <b>{formatUsd(series.max)}</b>
          </span>
        ) : (
          <>
            <span>
              High
              <b>{formatUsd(series.max)}</b>
            </span>
            <span>
              Low
              <b>{formatUsd(series.min)}</b>
            </span>
          </>
        )}
      </div>
      <div className={styles.historyLineBox}>
        <svg
          viewBox={`0 0 ${CHART_BOX.width} ${CHART_BOX.height}`}
          className={styles.historySvg}
          role="img"
          aria-label={describe(series)}
          preserveAspectRatio="none"
        >
          {[...new Set([y(series.max), y(series.min)])].map((at) => (
            <line key={at} x1={0} x2={CHART_BOX.width} y1={at} y2={at} className={styles.historyGuide} />
          ))}
          {lines.map((d) => (
            <path key={d} d={d} className={styles.historyLine} fill="none" />
          ))}
          {/* A day with no neighbour has no line to carry it: a short stroke marks it. */}
          {alone.map((p) => (
            <path
              key={p.day}
              d={`M${x(p) - 2},${y(p.price)} L${x(p) + 2},${y(p.price)}`}
              className={styles.historyLine}
              fill="none"
            />
          ))}
        </svg>
      </div>
    </div>
  );
}

/** The whole chart in words: what a sighted reader gets from the line and its labels. */
function describe(series: PriceSeries): string {
  const { points, latest, min, max } = series;
  const first = points[0];
  const on = (p: PricePoint) => `${formatUsd(p.price)} on ${formatDay(p.day, series)}`;
  const high = points.find((p) => p.price === max) ?? latest;
  const low = points.find((p) => p.price === min) ?? latest;
  const missing = series.span - points.length;
  return [
    `${finishLabel(series.finish)} price from ${formatDay(first.day, series)} to ${formatDay(latest.day, series)}.`,
    samePrice(max, min)
      ? `No change: ${formatUsd(max)} throughout.`
      : `First ${on(first)}, last ${on(latest)}. High ${on(high)}, low ${on(low)}.`,
    `${points.length} days recorded${missing > 0 ? `, ${missing} without a price` : ""}.`,
  ].join(" ");
}

function samePrice(a: number, b: number): boolean {
  return cents(a) === cents(b);
}

function cents(price: number): number {
  return Math.round(price * 100);
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * "Dec 14" for a server day, with the year when the series crosses one. Noon
 * local, so no time zone can move it to the 13th.
 */
function formatDay(day: string, series?: PriceSeries): string {
  const years = series && series.points[0].day.slice(0, 4) !== series.latest.day.slice(0, 4);
  return new Date(`${day}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(years ? { year: "numeric" } : {}),
  });
}
