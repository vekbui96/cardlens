import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLibrary } from "../../../app/LibraryProvider.tsx";
import { useSets } from "../../../hooks/useSets.ts";
import { printingsCache } from "../../../storage/caches.ts";
import type { SetSizes } from "../../../models/setCompletion.ts";
import { chaseScope, isChasing, readGoals } from "../../../storage/goals.ts";
import { setIdFromCardId } from "../../../utils/cardId.ts";
import { Chip, ErrorNotice, Panel, Stack, failedOrRetrying } from "../../primitives/index.ts";
import { ChasedSets } from "./ChasedSets.tsx";
import { CopyWantList } from "./CopyWantList.tsx";
import { ShoppingView } from "./ShoppingView.tsx";
import {
  buildShopping,
  filterSingles,
  singleOnlyRarities,
  wantedLine,
  withSingleRarities,
  withSingleSets,
  type ShoppingEntry,
} from "./shopping.ts";
import { holdShoppingMemory, readShoppingMemory } from "./shoppingMemory.ts";
import { SetSkeleton, WantSetSection, type SectionKind } from "./WantSetSection.tsx";
import { WantedCards } from "./WantedCards.tsx";
import {
  DEFAULT_WANT_FILTERS,
  WANT_SORT_LABELS,
  applyWantFilters,
  isFiltering,
  readWantFilters,
  storeWantFilters,
  wantFilteredHeadline,
  wantRarities,
  type WantFilters,
  type WantSort,
} from "./wantFilters.ts";
import { sumWant, wantHeadline, type WantSet } from "./wantList.ts";
import styles from "./wantlist.module.css";

/** Sets fetched at once. Cached ones go first and settle at once, so this caps network work only. */
const CONCURRENT = 3;

/** A chased set with nothing owned; one array, so a section's memo stays put. */
const NONE_OWNED: readonly string[] = [];

interface StartedSet {
  setId: string;
  setName: string;
  ownedNumbers: readonly string[] | null;
  /** Set only for a base-set chase; the set object itself, so a section's memo stays put. */
  baseSizes?: SetSizes;
}

interface SectionState {
  kind: SectionKind;
  want: WantSet | null;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** One set's missing cards as shopping entries. */
const setEntries = ({ setName, want }: { setName: string; want: WantSet }): ShoppingEntry[] =>
  want.cards.map((c) => ({
    cardId: c.cardId ?? `${setName}-${c.collectorNumber}`,
    name: c.name ?? `Card ${c.collectorNumber}`,
    setName,
    collectorNumber: c.collectorNumber,
    finish: c.finish,
    price: c.price,
  }));

/**
 * The Want list: every card missing from the sets you have started or are
 * chasing, grouped by set, with what finishing would cost.
 *
 * Only sets with at least one owned card, or a goal, are fetched, each through the Set
 * screen's own data path (one request a set, cached printings first), and at
 * most `CONCURRENT` uncached sets at a time, cached ones first, so opening this
 * never fans out across the whole catalog at once. Each set loads, fails and
 * retries on its own; the header adds up what has arrived and says how many
 * sets are still on the way, so a partial total never passes for a full one.
 */
export function WantListScreen() {
  const { ownedCountsBySet, ownedNumbersBySet, ownedFinishes } = useLibrary();
  const setsQuery = useSets();
  const sets = setsQuery.data;
  // Nothing cached and the request failed (or is being retried): never "Loading" forever.
  const setsFailed = sets === undefined && failedOrRetrying(setsQuery);

  // Device-local goals, read once per visit: they are changed on the Set and card screens.
  const [goals] = useState(readGoals);
  const wanted = goals.cards.filter((cardId) => ownedFinishes(cardId).length === 0);

  // Every listed set: started (a card owned) or chased.
  const started = useMemo<StartedSet[]>(() => {
    if (!sets) return [];
    return sets
      .filter((set) => (ownedCountsBySet[set.id] ?? 0) > 0 || isChasing(goals, set.id))
      .map((set) => {
        const count = ownedCountsBySet[set.id] ?? 0;
        const owned = ownedNumbersBySet[set.id];
        return {
          setId: set.id,
          setName: set.name,
          // Home's rule: numbers that do not add up to the cards held are not used.
          ownedNumbers: count === 0 ? NONE_OWNED : owned && owned.length === count ? owned : null,
          ...(chaseScope(goals, set.id) === "base" ? { baseSizes: set } : {}),
        };
      });
  }, [sets, goals, ownedCountsBySet, ownedNumbersBySet]);

  // Cached printings first: they paint at once and cost nothing.
  const startOrder = useMemo(
    () =>
      [...started].sort(
        (a, b) => Number(!printingsCache.get(a.setId)) - Number(!printingsCache.get(b.setId)),
      ),
    [started],
  );

  const [states, setStates] = useState<Record<string, SectionState>>({});
  const onState = useCallback((setId: string, kind: SectionKind, want: WantSet | null) => {
    setStates((prev) =>
      prev[setId]?.kind === kind && prev[setId]?.want === want ? prev : { ...prev, [setId]: { kind, want } },
    );
  }, []);

  const settled = started.filter((s) => states[s.setId] && states[s.setId].kind !== "loading").length;
  // Only ever grows, so a retry going back to "loading" never unmounts a later set.
  const [reach, setReach] = useState(CONCURRENT);
  useEffect(() => setReach((r) => Math.max(r, settled + CONCURRENT)), [settled]);
  const allowed = useMemo(() => new Set(startOrder.slice(0, reach).map((s) => s.setId)), [startOrder, reach]);

  // The shopping view: what is on screen plus the single wanted cards, priced as their rows price them.
  const [shopping, setShopping] = useState(() => readShoppingMemory().on);
  useEffect(() => holdShoppingMemory({ on: shopping }), [shopping]);
  const [singles, setSingles] = useState<Record<string, ShoppingEntry | null>>({});
  const onResolved = useCallback((cardId: string, entry: ShoppingEntry | null) => {
    setSingles((prev) =>
      cardId in prev && JSON.stringify(prev[cardId]) === JSON.stringify(entry)
        ? prev
        : { ...prev, [cardId]: entry },
    );
  }, []);
  const loadedSingles = wanted.flatMap((id) => singles[id] ?? []);

  const [stored, setStored] = useState(readWantFilters);
  const update = useCallback((next: WantFilters) => {
    setStored(next);
    storeWantFilters(next);
  }, []);
  // Only Shopping view lists single wanted cards among the filtered ones, so only there can their set be
  // picked. The card's id says its set, so the pick holds while the card is loading or after it failed.
  const singleSetPicked = shopping && wanted.some((id) => setIdFromCardId(id) === stored.setId);
  // A remembered set that is not offered is not a filter: it would hide everything.
  const setId =
    stored.setId !== null &&
    started.length > 0 &&
    !singleSetPicked &&
    !started.some((s) => s.setId === stored.setId)
      ? null
      : stored.setId;
  // With no listed set there is no Set menu and a saved set filters nothing (see `singleFilters`):
  // every wanted card is listed, so there is no picked set to offer or to explain.
  const hasSetMenu = started.length > 0;
  const offered = shopping ? withSingleSets(started, loadedSingles) : started;
  // The picked set's one wanted card may not have arrived: the menu still has to offer it.
  const setOptions =
    shopping && hasSetMenu && setId !== null && !offered.some((s) => s.setId === setId)
      ? [...offered, { setId, setName: sets?.find((s) => s.id === setId)?.name ?? setId }]
      : offered;
  // The picked set's wanted cards, when it is not a listed set and none of them has arrived.
  const awaited =
    shopping && hasSetMenu && setId !== null && !started.some((s) => s.setId === setId)
      ? wanted.filter((id) => setIdFromCardId(id) === setId)
      : [];
  const awaitedLine =
    awaited.length === 0 || awaited.some((id) => singles[id])
      ? null
      : awaited.some((id) => !(id in singles))
        ? "Still loading the wanted card from this set."
        : "The wanted card from this set did not load.";

  const readyWants = started.map((s) => states[s.setId]?.want);
  const setRarities = wantRarities(
    started.filter((s) => setId === null || s.setId === setId).map((s) => states[s.setId]?.want),
  );
  // Outside Shopping view a rarity only singles have is not a filter either. It stays stored.
  const ignored =
    shopping || started.length === 0 ? [] : singleOnlyRarities(stored.rarities, setRarities, loadedSingles);
  const ignoredKey = JSON.stringify(ignored);
  // Memoised on the ignored names, not the array: the set sections are memoised on `filters`.
  const filters = useMemo<WantFilters>(() => {
    const skip = JSON.parse(ignoredKey) as string[];
    if (setId === stored.setId && skip.length === 0) return stored;
    return { ...stored, setId, rarities: stored.rarities.filter((r) => !skip.includes(r)) };
  }, [stored, setId, ignoredKey]);
  const filtering = isFiltering(filters);
  /** A change made on screen, on top of every stored rarity, the ignored ones too. */
  const change = (patch: Partial<WantFilters>) => update({ ...filters, rarities: stored.rarities, ...patch });
  const present = shopping ? withSingleRarities(setRarities, loadedSingles, filters.setId) : setRarities;
  const rarities = [...present, ...filters.rarities.filter((r) => !present.includes(r))];

  const totals = sumWant(readyWants);
  const shownTotals = sumWant(
    started.map((s) => {
      const want = states[s.setId]?.want;
      return want && (filters.setId === null || filters.setId === s.setId)
        ? applyWantFilters(want, filters)
        : null;
    }),
  );
  // What is on screen, for "Copy want list": the same filters and sort, per set.
  const copySections = started.flatMap((s) => {
    const want = states[s.setId]?.want;
    return want && (filters.setId === null || filters.setId === s.setId)
      ? [{ setName: s.setName, want: applyWantFilters(want, filters) }]
      : [];
  });
  const loading = sets === undefined ? null : started.length - settled;
  const failed = started.filter((s) => states[s.setId]?.kind === "error").length;
  const knownSets = Object.keys(ownedCountsBySet).filter((id) => (ownedCountsBySet[id] ?? 0) > 0).length;

  // With no started set there are no filter controls, so a remembered filter must not hide singles.
  const singleFilters = hasSetMenu ? filters : DEFAULT_WANT_FILTERS;
  const shownSetEntries = copySections.flatMap(setEntries);
  const shownSingles = filterSingles(loadedSingles, singleFilters);
  const shoppingList = buildShopping([...shownSetEntries, ...shownSingles]);
  // Before the Set and rarity filters: a ticked card they hide still counts.
  const allShopping = buildShopping([
    ...started.flatMap((s) => {
      const want = states[s.setId]?.want;
      return want ? setEntries({ setName: s.setName, want }) : [];
    }),
    ...loadedSingles,
  ]);
  const singlesPending = wanted.filter((id) => !(id in singles)).length;
  // A card that would not load has no rarity to judge, but its id still says which set it is from.
  const inSetFilter = (id: string): boolean =>
    singleFilters.setId === null || setIdFromCardId(id) === singleFilters.setId;
  const missingCards = wanted.filter((id) => singles[id] === null && inSetFilter(id));
  // The header's own count: what the singles add to the set cards on screen, as Shopping view counts them.
  const inSets = new Set(shownSetEntries.map((e) => e.cardId));
  const extra = (id: string): boolean => !inSets.has(id) && inSetFilter(id);
  const singlesLine = wantedLine(
    buildShopping(shownSingles.filter((e) => !inSets.has(e.cardId))),
    wanted.filter((id) => !(id in singles) && extra(id)).length,
    wanted.filter((id) => singles[id] === null && extra(id)).length,
    started.length > 0 ? "plus " : "",
  );
  // Present from the first render (as "still loading"), so arriving prices do not move the page.
  const singlesMeta =
    singlesLine !== null ? (
      <p className={styles.meta} data-testid="want-singles">
        {singlesLine}
      </p>
    ) : null;
  const notLoaded = [
    ...(setsFailed ? ["your sets"] : []),
    ...started.filter((s) => states[s.setId]?.kind === "error").map((s) => s.setName),
    ...(missingCards.length > 0 ? [plural(missingCards.length, "wanted card", "wanted cards")] : []),
  ];

  // The retries of whatever failed, registered by the (possibly hidden) sections and rows.
  const retries = useRef(new Map<string, () => void>());
  const onRetryReady = useCallback((key: string, retry: () => void) => {
    retries.current.set(key, retry);
  }, []);
  const [pendingCards, setPendingCards] = useState<Record<string, boolean>>({});
  const onPending = useCallback((cardId: string, pending: boolean) => {
    setPendingCards((prev) => (prev[cardId] === pending ? prev : { ...prev, [cardId]: pending }));
  }, []);
  const [retriedSets, setRetriedSets] = useState<ReadonlySet<string>>(() => new Set());

  // What the shopping list is short of. A retried set stays named while it loads
  // again, so the notice (and the focused button) does not vanish mid-press.
  const missingSets = started.filter(
    (s) =>
      (filters.setId === null || filters.setId === s.setId) &&
      (states[s.setId]?.kind === "error" ||
        (retriedSets.has(s.setId) && states[s.setId]?.kind === "loading")),
  );
  const missingNames = [
    ...missingSets.map((s) => s.setName),
    ...missingCards.map((id) => `wanted card ${id}`),
  ];
  const retrying =
    missingSets.some((s) => states[s.setId]?.kind === "loading") ||
    missingCards.some((id) => pendingCards[id]);
  const retryMissing = () => {
    setRetriedSets(new Set(missingSets.map((s) => s.setId)));
    for (const key of [...missingSets.map((s) => s.setId), ...missingCards]) retries.current.get(key)?.();
  };

  return (
    <Stack gap={5}>
      <header>
        <h1 className={styles.title}>Want list</h1>
        {setsFailed ? null : loading === null ? (
          <p className={styles.meta}>Loading your sets…</p>
        ) : started.length === 0 ? (
          <Stack gap={1}>
            {singlesMeta}
            {knownSets > 0 ? (
              <p className={styles.meta}>None of the sets you collect are in the catalog yet.</p>
            ) : wanted.length === 0 ? (
              <p className={styles.meta}>
                Nothing collected yet. Mark a card in any set and the rest of that set shows up here.
              </p>
            ) : null}
          </Stack>
        ) : (
          <Stack gap={1}>
            <p className={styles.headline} data-testid="want-headline">
              {settled === 0
                ? "Counting what is missing…"
                : filtering
                  ? wantFilteredHeadline(shownTotals)
                  : wantHeadline(totals)}
            </p>
            {singlesMeta}
            {loading > 0 || failed > 0 ? (
              <p className={styles.meta}>
                {[
                  loading > 0 ? `${plural(loading, "set", "sets")} still loading` : null,
                  failed > 0 ? `${plural(failed, "set", "sets")} could not be loaded` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
          </Stack>
        )}
      </header>

      {setsFailed ? (
        <ErrorNotice
          title="Your sets could not be loaded"
          stillWorks="Your collection is not affected."
          busy={setsQuery.isFetching}
          onRetry={() => void setsQuery.refetch()}
        >
          The set list did not load, so what is missing from your sets cannot be shown.
        </ErrorNotice>
      ) : null}

      {/* While it is on the chip stays, even before the sets arrive: no jump, and always a way out. */}
      {started.length > 0 || wanted.length > 0 || shopping ? (
        <div className={styles.chips}>
          <Chip
            tone={shopping ? "accent" : "default"}
            pressed={shopping}
            onPress={() => setShopping(!shopping)}
          >
            Shopping view
          </Chip>
        </div>
      ) : null}

      {hasSetMenu ? (
        <Stack gap={3}>
          <label className={styles.control}>
            <span className={styles.controlLabel}>Set</span>
            <select
              className={styles.select}
              data-filter-options={shopping ? "with-singles" : "sets"}
              value={filters.setId ?? ""}
              onChange={(e) => change({ setId: e.target.value || null })}
            >
              <option value="">All sets</option>
              {setOptions.map((s) => (
                <option key={s.setId} value={s.setId}>
                  {s.setName}
                </option>
              ))}
            </select>
          </label>
          {rarities.length > 0 ? (
            <div
              role="group"
              aria-label="Rarity"
              className={styles.chips}
              data-ignored-rarities={ignored.length || undefined}
            >
              {rarities.map((rarity) => {
                const on = filters.rarities.includes(rarity);
                return (
                  <Chip
                    key={rarity}
                    tone={on ? "accent" : "default"}
                    pressed={on}
                    onPress={() =>
                      change({
                        rarities: on
                          ? stored.rarities.filter((r) => r !== rarity)
                          : [...stored.rarities, rarity],
                      })
                    }
                  >
                    {rarity}
                  </Chip>
                );
              })}
            </div>
          ) : null}
          <div role="group" aria-label="Sort" className={styles.chips}>
            {shopping
              ? null
              : (Object.keys(WANT_SORT_LABELS) as WantSort[]).map((sort) => (
                  <Chip
                    key={sort}
                    tone={filters.sort === sort ? "accent" : "default"}
                    pressed={filters.sort === sort}
                    onPress={() => change({ sort })}
                  >
                    {WANT_SORT_LABELS[sort]}
                  </Chip>
                ))}
            {filtering ? (
              // Clears what is on screen; an ignored rarity is not, so it is kept.
              <Chip onPress={() => change({ setId: null, rarities: ignored })}>Clear filters</Chip>
            ) : null}
            {shopping ? null : (
              <CopyWantList sections={copySections} notLoaded={failed} ready={loading === 0} />
            )}
          </div>
        </Stack>
      ) : null}

      {shopping && missingNames.length > 0 ? (
        <ErrorNotice
          stillWorks="Everything else is listed, and the total counts only what is listed."
          busy={retrying}
          onRetry={retryMissing}
        >
          Not loaded, so missing from this list: {missingNames.join(", ")}.
        </ErrorNotice>
      ) : null}

      {awaitedLine !== null ? <p className={styles.meta}>{awaitedLine}</p> : null}

      {shopping ? (
        <ShoppingView
          list={shoppingList}
          all={allShopping}
          notLoaded={notLoaded}
          // "Nothing to shop for" would be wrong while the picked set's card is missing.
          ready={loading === 0 && singlesPending === 0 && awaitedLine === null}
          canCopy={(loading === 0 || setsFailed) && singlesPending === 0}
          waiting={{
            setListMissing: sets === undefined,
            sets: started.filter((s) => !states[s.setId]?.want),
            cards: wanted.filter((id) => !singles[id]),
          }}
        />
      ) : null}

      {/* Hidden, not unmounted, while shopping: these are what load the cards and prices. */}
      <div hidden={shopping}>
        <Stack gap={5}>
          {setsFailed ? null : sets === undefined ? (
            <SetSkeleton setName="Sets" />
          ) : (
            <ChasedSets
              rows={started
                .filter((s) => isChasing(goals, s.setId))
                .map((s) => ({
                  setId: s.setId,
                  setName: s.setName,
                  kind: states[s.setId]?.kind ?? "loading",
                  want: states[s.setId]?.want ?? null,
                }))}
              total={totals.total}
              partial={(loading ?? 0) > 0 || failed > 0}
            />
          )}

          <WantedCards
            cardIds={wanted}
            onResolved={onResolved}
            onRetryReady={onRetryReady}
            onPending={onPending}
          />

          {started.map((set) =>
            allowed.has(set.setId) ? (
              <WantSetSection
                key={set.setId}
                setId={set.setId}
                setName={set.setName}
                ownedNumbers={set.ownedNumbers}
                baseSizes={set.baseSizes}
                filters={filters}
                onState={onState}
                onRetryReady={onRetryReady}
              />
            ) : filters.setId === null || filters.setId === set.setId ? (
              <SetSkeleton key={set.setId} setName={set.setName} />
            ) : null,
          )}

          {loading === 0 && failed === 0 && filtering && totals.missing > 0 && shownTotals.missing === 0 ? (
            <Panel title="Nothing matches" headingLevel={2}>
              <p className={styles.meta}>
                No missing card matches these filters. Clear them to see everything.
              </p>
            </Panel>
          ) : null}

          {loading === 0 && started.length > 0 && totals.missing === 0 && failed === 0 ? (
            <Panel title="Nothing missing" headingLevel={2}>
              <p className={styles.meta}>
                Every set you have started is complete, as far as its printings are known.
              </p>
            </Panel>
          ) : null}
        </Stack>
      </div>
    </Stack>
  );
}
