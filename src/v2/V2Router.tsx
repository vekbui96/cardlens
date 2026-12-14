import { Suspense } from "react";
import { useNavigation } from "../app/NavigationProvider.tsx";
import type { Screen } from "../app/navigation.ts";
import { lazyWithReload } from "../app/staleChunk.ts";
import { V2ErrorBoundary } from "./shell/V2ErrorBoundary.tsx";
import { Panel, ScreenReaderOnly, Stack } from "./primitives/index.ts";
import styles from "./shell/V2Shell.module.css";

/**
 * Which v2 screen to render.
 *
 * Phase 0 shipped this with every screen unbuilt on purpose, and Phase 1
 * replaces them one at a time.
 *
 * **No stream edits this file.** A stream exports its screen from its own
 * `src/v2/screens/<name>/index.ts` and the integrator adds the lazy import and
 * the case. Nine streams each appending to one shared file is nine merge
 * conflicts on the file that decides whether the app runs at all — and they
 * would all be resolved by whoever merged last, who has the least context.
 *
 * A screen with no case falls through to `NotBuilt`, which names the spec that
 * owns it. That is the honest state during a rebuild: "this is next", not
 * "this is broken".
 */

const Workshop = lazyWithReload(() => import("./dev/Workshop.tsx").then((m) => ({ default: m.Workshop })));

/*
 * Screens, one lazy import each.
 *
 * This file is the ONLY place a stream's work is wired in, and no stream edits
 * it — the integrator does. Nine streams each appending a line to one shared
 * file is nine merge conflicts on the file that decides whether the app runs.
 */
const Home = lazyWithReload(() => import("./screens/home/index.ts").then((m) => ({ default: m.HomeScreen })));
/** One screen behind three route names — see specs/02-collection.md. */
const Collection = lazyWithReload(() =>
  import("./screens/collection/index.ts").then((m) => ({ default: m.CollectionScreen })),
);
const SetCards = lazyWithReload(() =>
  import("./screens/set/index.ts").then((m) => ({ default: m.SetCardsScreen })),
);
const Binders = lazyWithReload(() =>
  import("./screens/binders/index.ts").then((m) => ({ default: m.BindersScreen })),
);
const Target = lazyWithReload(() =>
  import("./screens/target/index.ts").then((m) => ({ default: m.TargetScreen })),
);
const Sealed = lazyWithReload(() =>
  import("./screens/sealed/index.ts").then((m) => ({ default: m.SealedScreen })),
);
const Search = lazyWithReload(() =>
  import("./screens/search/index.ts").then((m) => ({ default: m.SearchScreen })),
);
const CardDetails = lazyWithReload(() =>
  import("./screens/details/index.ts").then((m) => ({ default: m.CardDetailsScreen })),
);
const Binder = lazyWithReload(() =>
  import("./screens/binder/index.ts").then((m) => ({ default: m.BinderScreen })),
);
const Scan = lazyWithReload(() => import("./screens/scan/index.ts").then((m) => ({ default: m.ScanScreen })));
const WantList = lazyWithReload(() =>
  import("./screens/wantlist/index.ts").then((m) => ({ default: m.WantListScreen })),
);
const WatchList = lazyWithReload(() =>
  import("./screens/watchlist/WatchListScreen.tsx").then((m) => ({ default: m.WatchListScreen })),
);
const Insights = lazyWithReload(() =>
  import("./screens/insights/index.ts").then((m) => ({ default: m.InsightsScreen })),
);
const AddMany = lazyWithReload(() =>
  import("./screens/addmany/index.ts").then((m) => ({ default: m.AddManyScreen })),
);
const TradeBuilder = lazyWithReload(() =>
  import("./screens/tradebuilder/index.ts").then((m) => ({ default: m.TradeBuilderScreen })),
);
/*
 * The three public pages. A visitor who opens one of these will usually never
 * open another screen in this app, so they are their own chunk — nobody
 * downloads the whole rebuild to look at somebody's binder once.
 */
const Showcase = lazyWithReload(() =>
  import("./screens/share/index.ts").then((m) => ({ default: m.ShowcaseScreen })),
);
const LiveShowcase = lazyWithReload(() =>
  import("./screens/share/index.ts").then((m) => ({ default: m.LiveShowcaseScreen })),
);
const TradeShare = lazyWithReload(() =>
  import("./screens/share/index.ts").then((m) => ({ default: m.TradeShareScreen })),
);

/**
 * The spec that owns each screen, and therefore who to go and ask. Shown on
 * the placeholder, so an unbuilt screen answers "when?" instead of just
 * looking broken.
 */
const OWNER: Partial<Record<Screen["name"], { spec: string; title: string }>> = {
  home: { spec: "01-home", title: "Home" },
  collection: { spec: "02-collection", title: "Collection & sets" },
  sets: { spec: "02-collection", title: "Collection & sets" },
  owned: { spec: "02-collection", title: "Everything owned" },
  set: { spec: "03-set-cards", title: "Set cards" },
  binders: { spec: "04-binders", title: "Binders" },
  binder: { spec: "05-binder", title: "Binder builder" },
  scan: { spec: "06-scan", title: "Scan" },
  showcase: { spec: "07-shares", title: "Showcase" },
  live: { spec: "07-shares", title: "Live share" },
  trade: { spec: "07-shares", title: "Trade share" },
  target: { spec: "08-target-sealed", title: "Target" },
  sealed: { spec: "08-target-sealed", title: "Sealed" },
  results: { spec: "09-search-details", title: "Search" },
  details: { spec: "09-search-details", title: "Card details" },
};

export function V2Router() {
  const { screen } = useNavigation();

  return (
    <V2ErrorBoundary resetKey={screen.name}>
      <Suspense fallback={<ScreenSkeleton />}>{render(screen)}</Suspense>
    </V2ErrorBoundary>
  );
}

function render(screen: Screen) {
  switch (screen.name) {
    case "home":
      return <Home />;
    case "collection":
    case "sets":
    case "owned":
      return <Collection />;
    case "set":
      return <SetCards setId={screen.setId} setName={screen.setName} />;
    case "binders":
      return <Binders />;
    case "binder":
      return <Binder binderId={screen.binderId} />;
    case "scan":
      return <Scan />;
    case "showcase":
      return <Showcase setId={screen.setId} setName={screen.setName} payload={screen.payload} />;
    case "live":
      return <LiveShowcase shareId={screen.shareId} />;
    case "trade":
      return <TradeShare shareId={screen.shareId} />;
    case "target":
      return <Target />;
    case "sealed":
      return <Sealed />;
    case "results":
      return <Search query={screen.query} />;
    case "details":
      return <CardDetails cardId={screen.cardId} {...(screen.summary ? { summary: screen.summary } : {})} />;
    case "wantlist":
      return <WantList />;
    case "watchlist":
      return <WatchList />;
    case "insights":
      return <Insights />;
    case "addmany":
      return <AddMany />;
    case "tradebuilder":
      return <TradeBuilder />;
    case "workshop":
      return <Workshop />;
    default:
      return <NotBuilt screen={screen} />;
  }
}

/**
 * A screen that has not been built yet.
 *
 * It says which spec owns it and stays inside the shell, so the header, the
 * navigation and the version switch all still work. During a rebuild the
 * honest empty state is worth more than a blank page: it is the difference
 * between "this is next" and "this is broken".
 */
function NotBuilt({ screen }: { screen: Screen }) {
  const owner = OWNER[screen.name];
  return (
    <Stack gap={4}>
      <Panel title={owner?.title ?? screen.name} tone="raised">
        <Stack gap={3}>
          <p>
            Not built yet. This screen belongs to <code>docs/v2/specs/{owner?.spec ?? "—"}.md</code>, and
            Phase 1 has not reached it.
          </p>
          <p>
            The old interface has it today — switch to V1 in the header. Both versions read the same
            collection, so nothing here is lost.
          </p>
        </Stack>
      </Panel>
    </Stack>
  );
}

/**
 * The shell stays; only the content area shows the wait. A spinner on an empty
 * page makes every screen change look like a full page load, when what is
 * actually happening is one lazy chunk arriving.
 */
export function ScreenSkeleton() {
  return (
    <div className={styles.skeleton} aria-busy="true" aria-live="polite">
      <ScreenReaderOnly>Loading</ScreenReaderOnly>
      <div className={`${styles.skeletonBar} ${styles.skeletonBarWide}`} />
      <div className={styles.skeletonBar} />
      <div className={styles.skeletonBar} />
    </div>
  );
}
