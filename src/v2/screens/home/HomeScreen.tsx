import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { pulledLine } from "./pulledLine.ts";
import { useLibrary } from "../../../app/LibraryProvider.tsx";
import { screenToPath } from "../../../app/screenUrl.ts";
import { completeSetCount, continueTarget, topProgress } from "../../../features/home/continueSet.ts";
import { useConnectDevice } from "../../../hooks/useConnectDevice.ts";
import { useLibraryValue } from "../../../hooks/useLibraryValue.ts";
import { useHomeLoadMetric } from "../../../hooks/useHomeLoadMetric.ts";
import { useSinceLastLooked } from "../../../hooks/useSinceLastLooked.ts";
import { useOwnedCards } from "../../../hooks/useOwnedCards.ts";
import { useSets } from "../../../hooks/useSets.ts";
import { countBinder, type Binder } from "../../../models/binderLayout.ts";
import { printingsCache } from "../../../storage/caches.ts";
import { finishLineText, homeFinishParts } from "./finishLine.ts";
import { Card, Panel, Stack } from "../../primitives/index.ts";
import { EmptyHome } from "./EmptyHome.tsx";
import { GrowthChart } from "./GrowthChart.tsx";
import { MoversPanel } from "./MoversPanel.tsx";
import { ProgressPanel } from "./ProgressPanel.tsx";
import { ValueHistoryPanel } from "./ValueChart.tsx";
import { WatchMovedRow } from "../watchlist/WatchMovedRow.tsx";
import { ValuePanel } from "./ValuePanel.tsx";
import { syncNotice } from "./homeSummary.ts";
import styles from "./Home.module.css";

/**
 * Home: what is my collection, and what is it worth, right now.
 *
 * ## Why there is no row of destination tiles
 *
 * The spec lists Sets, Search, Scan, Binders, Sealed and Target as parity items
 * and asks for "actions as a row of tiles" at 1440. They are not in the file the
 * parity checklist cites — `web/home/WebHomeScreen.tsx` has no such tiles, and
 * says why in a comment. They are in v1's APP BAR, and v2's shell nav is that
 * app bar's direct successor: all six are one click away from here and from
 * every other screen, already marked with `aria-current`.
 *
 * Restating them down the page would spend the most valuable surface in the app
 * on a control the reader already has, and would put two competing answers to
 * "where do I go" on the same screen — one of which goes out of date the moment
 * the nav gains an entry. So the tiles Home does draw are the ones that carry
 * something the nav cannot: a set with your progress on it, a shelf with a count,
 * a total with its denominator. Every one of them is a link with a real target.
 *
 * ## Why sync is usually absent
 *
 * The shell prints `syncLine`'s label on every screen, this one included. Home
 * adds a panel only for the two states that stay broken until a person acts —
 * see `syncNotice`.
 *
 * ## The request budget
 *
 * This screen adds NO requests. Every hook it calls is one the app already runs
 * and shares a cache key with, and the collection is priced by a single
 * `/api/catalog/prices` call for every set at once. That call replaced nineteen
 * per-set ones at 4.5–6.7s each, several of which failed outright and left Home
 * reporting "480 of 973 printings priced". `homeSummary.test.ts` asserts that
 * nothing in this directory opens a query of its own.
 *
 * The one exception is deliberate and small: a connected device asks the server
 * once for its daily value rows (`useValueHistory`, #117) — a single GET that
 * no other hook could answer, never one per set.
 */
export function HomeScreen() {
  const {
    collection,
    ownedCountsBySet,
    ownedFinishCountsBySet,
    ownedNumbersBySet,
    totalFinishesOwned,
    ownedStamps,
    binders,
    syncStatus,
  } = useLibrary();
  const connectDevice = useConnectDevice();
  const [connected, setConnected] = useState(false);
  const { data: sets } = useSets();
  const client = useQueryClient();
  const value = useLibraryValue();
  useHomeLoadMetric(value);
  // One localStorage read and write once prices settle — no request (#110).
  const since = useSinceLastLooked({
    total: value.total,
    cards: collection.length,
    priced: value.priced,
    printings: value.printings,
    pending: value.pending,
  });
  /*
   * The rows My cards lists, on query keys the total above already fetches, so
   * no request is added. Movers are drawn only once names and prices have
   * settled: a list taken mid-load would reshuffle in front of the reader.
   */
  const owned = useOwnedCards({ backfill: false });
  const moverRows = owned.pricing === 0 && owned.pending === 0 ? owned.rows : null;

  const notice = syncNotice(syncStatus);

  if (collection.length === 0) {
    return (
      <Stack gap={5}>
        {notice ? <SyncNotice label={notice.label} detail={notice.detail} /> : null}
        <EmptyHome
          syncStatus={syncStatus}
          onConnect={() => {
            setConnected(true);
            void connectDevice();
          }}
        />
      </Stack>
    );
  }

  const resume = continueTarget(
    collection,
    sets,
    ownedCountsBySet,
    ownedFinishCountsBySet,
    ownedNumbersBySet,
  );
  /*
   * Base, not master. This list answers "what can I finish", and ranking on the
   * master tier buries the set three commons short behind one that needs a
   * chase card nobody pulls — see topProgress.
   */
  const rows = topProgress(ownedCountsBySet, sets, ownedNumbersBySet).map((row) => {
    // A cache read, never a request: a set whose printings this device has not
    // stored yet shows the count alone.
    const owned = ownedNumbersBySet[row.setId];
    const finish = homeFinishParts({
      cards: row.cards,
      total: row.total,
      ownedNumbers: owned && owned.length === row.cards ? owned : null,
      byNumber: printingsCache.get(row.setId)?.value.byNumber ?? null,
    });
    return { ...row, finish, finishLine: finishLineText(finish) };
  });
  const setCount = Object.keys(ownedCountsBySet).length;
  const completeCount = completeSetCount(ownedCountsBySet, sets, ownedNumbersBySet);

  return (
    <Stack gap={5}>
      {notice ? <SyncNotice label={notice.label} detail={notice.detail} /> : null}
      {/* Only after the person pressed Connect on the empty Home: the count is the collection that arrived. */}
      {connected ? (
        <p role="status" className={styles.emptySyncLine}>
          {pulledLine(collection.length)} <a href={`#${screenToPath({ name: "sets" })}`}>Browse your sets</a>
        </p>
      ) : null}

      <header>
        <h1 className={styles.title}>Your collection</h1>
        <p className={styles.stats}>
          <span className={styles.statNumber}>{collection.length.toLocaleString()}</span> cards ·{" "}
          <span className={styles.statNumber}>{totalFinishesOwned.toLocaleString()}</span> printings ·{" "}
          <span className={styles.statNumber}>{setCount.toLocaleString()}</span>{" "}
          {setCount === 1 ? "set" : "sets"}
          {/* Only once the set list has loaded, so the figure never jumps in wrong. */}
          {completeCount > 0 ? (
            <>
              {" "}
              ·{" "}
              <a
                className={styles.statLink}
                href={`#${screenToPath({ name: "sets" })}`}
                aria-label={`${completeCount} complete: see the Completed group`}
              >
                <span className={styles.statNumber}>{completeCount.toLocaleString()}</span> complete
              </a>
            </>
          ) : null}
        </p>
      </header>

      <div className={styles.top}>
        <ValuePanel
          total={value.total}
          movement={value.movement}
          since={since}
          pricing={{
            printings: value.printings,
            priced: value.priced,
            pending: value.pending,
            failed: value.failed,
            rateLimited: value.rateLimited,
            retrying: value.retrying,
            bySet: value.bySet,
            setNames: value.setNames,
            setsLoaded: sets !== undefined,
          }}
        />
        <GrowthChart stamps={ownedStamps} />
        {/*
          The one request Home causes beyond the shared hooks: the server's
          daily value rows (#117), through `useValueHistory`, only on a device
          with a sync token. Last in this row, so its arriving never moves the
          two panels above or beside it.
        */}
        <ValueHistoryPanel />
      </div>

      <ProgressPanel resume={resume} rows={rows} loading={sets === undefined} />

      {/* Below Sets in progress, so it appearing never moves what is above it. */}
      <MoversPanel
        rows={moverRows}
        loading={moverRows === null}
        failed={value.failed > 0}
        onRetry={() => {
          // The same two queries the Value panel's retry re-runs: no new request shape.
          void client.invalidateQueries({ queryKey: ["catalog-prices"] });
          void client.invalidateQueries({ queryKey: ["printings-value"] });
        }}
      />

      {/* Only when a watched card moved past the threshold (#434); nothing otherwise. */}
      <WatchMovedRow />

      {/*
        The one destination Home repeats from the nav, and only because it can
        say something the nav cannot: how many binders there are and how much is
        in them. Hidden entirely when there are none — an empty feature does not
        need advertising from the busiest screen in the app.
      */}
      {binders.length > 0 ? <Shelf count={binders.length} placed={placedCards(binders)} /> : null}
    </Stack>
  );
}

function placedCards(binders: Binder[]): number {
  return binders.reduce((sum, b) => sum + countBinder(b).cards, 0);
}

function Shelf({ count, placed }: { count: number; placed: number }) {
  const label = `${count} ${count === 1 ? "binder" : "binders"} · ${placed} ${placed === 1 ? "card" : "cards"} placed`;
  return (
    <Card
      href={`#${screenToPath({ name: "binders" })}`}
      label={`Binders: ${label}`}
      className={styles.tile}
      pad={4}
    >
      <Stack gap={1}>
        <span className={styles.resumeName}>Binders</span>
        <span className={styles.resumeMeta}>{label}</span>
      </Stack>
    </Card>
  );
}

function SyncNotice({ label, detail }: { label: string; detail: string }) {
  return (
    <Panel className={styles.sync} headingLevel={2} title={<span className={styles.syncLabel}>{label}</span>}>
      <p className={styles.syncDetail}>{detail}</p>
    </Panel>
  );
}
