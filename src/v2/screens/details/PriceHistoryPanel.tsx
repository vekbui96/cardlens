import { useMemo } from "react";
import { ErrorNotice, Panel, Skeleton, Stack } from "../../primitives/index.ts";
import { graphGeometry } from "../../../models/history.ts";
import { buildPriceSeries, type PriceSeries } from "../../../models/priceSeries.ts";
import { usePriceHistory, type PriceHistoryState } from "../../../hooks/usePriceHistory.ts";
import { finishLabel } from "../../../models/finishes.ts";
import { formatUsd } from "../../../utils/format.ts";
import { CHART_BOX } from "../home/chart.ts";
import styles from "./CardDetailsScreen.module.css";

/** The price history of a watched card; mounted only while the card is watched. */
export function PriceHistoryPanel({ cardId }: { cardId: string }) {
  const state = usePriceHistory(cardId, true);
  return <PriceHistory state={state} />;
}

/**
 * Drawn from whatever the hook says, so every state renders in a test without a
 * server. One fixed-height box for every state: nothing below it moves.
 */
export function PriceHistory({ state }: { state: PriceHistoryState }) {
  const days = state.status === "ready" ? state.days : null;
  const series = useMemo(() => (days ? buildPriceSeries(days) : null), [days]);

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
            <div className={styles.historyPlot}>
              {state.status === "loading" ? (
                <div className={styles.historySkeleton} role="status" aria-label="Loading price history">
                  <Skeleton height="100%" />
                </div>
              ) : series ? (
                <Line series={series} />
              ) : (
                <p className={styles.historyMessage}>
                  Not enough days yet. A line needs two recorded days; the server records one per day.
                </p>
              )}
            </div>
            {series ? (
              <p className={styles.historyReadout} aria-live="polite">
                {finishLabel(series.finish)} · {formatUsd(series.latest.price)} on{" "}
                <span data-snapshot="volatile">{series.latest.day}</span> · {series.points.length} recorded{" "}
                {series.points.length === 1 ? "day" : "days"}
              </p>
            ) : (
              // Reserves the readout's line so the panel keeps its height.
              <p className={styles.historyReadout} aria-hidden="true">
                &nbsp;
              </p>
            )}
          </>
        )}
      </Stack>
    </Panel>
  );
}

function Line({ series }: { series: PriceSeries }) {
  const geom = graphGeometry(
    [
      { t: 0, total: series.min },
      { t: Math.max(1, series.span - 1), total: series.max },
    ],
    CHART_BOX,
  );
  const x = (index: number) => round(geom.x(index));
  const y = (price: number) => round(geom.y(price));
  const lines = series.segments
    .filter((s) => s.length > 1)
    .map((s) => s.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.index)},${y(p.price)}`).join(" "));
  const alone = series.segments.filter((s) => s.length === 1).map((s) => s[0]);

  return (
    <svg
      viewBox={`0 0 ${CHART_BOX.width} ${CHART_BOX.height}`}
      className={styles.historySvg}
      role="img"
      aria-label={`${finishLabel(series.finish)} price over ${series.span} days: ${series.points.length} recorded, from ${formatUsd(series.min)} to ${formatUsd(series.max)}`}
      preserveAspectRatio="none"
    >
      {lines.map((d) => (
        <path key={d} d={d} className={styles.historyLine} fill="none" />
      ))}
      {/* A day with no neighbour has no line to carry it: a short stroke marks it. */}
      {alone.map((p) => (
        <path
          key={p.day}
          d={`M${x(p.index) - 2},${y(p.price)} L${x(p.index) + 2},${y(p.price)}`}
          className={styles.historyLine}
          fill="none"
        />
      ))}
    </svg>
  );
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
