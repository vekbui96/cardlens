import { VersionedStore } from "./versioned.ts";

/**
 * Collecting goals: which sets the collector is chasing, and single cards they
 * want.
 *
 * Device-local only. The key is `cardlens:v1:goals:v1`; the trailing `:v1`
 * versions this value alone. It is NOT part of sync (sync sends the collection
 * and binders explicitly), it is not a cache (`evictCaches` leaves it alone) and
 * nothing here reaches the server. Reads are corruption-safe, writes best-effort.
 */
export const GOALS_KEY = "goals:v1";

/** `base` = the base set (one printing per card); `every` = every printing. */
export type ChaseScope = "base" | "every";

export interface ChasedSet {
  setId: string;
  scope: ChaseScope;
}

export interface GoalsState {
  v: 1;
  sets: ChasedSet[];
  /** Ids of wanted single cards. */
  cards: string[];
}

export const EMPTY_GOALS: GoalsState = { v: 1, sets: [], cards: [] };

/** Never throws; anything unrecognisable becomes empty, bad entries are dropped. */
export function parseGoals(raw: unknown): GoalsState {
  if (typeof raw !== "object" || raw === null) return { ...EMPTY_GOALS, sets: [], cards: [] };
  const o = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const sets: ChasedSet[] = [];
  if (Array.isArray(o.sets)) {
    for (const s of o.sets) {
      if (typeof s !== "object" || s === null) continue;
      const { setId, scope } = s as Record<string, unknown>;
      if (typeof setId !== "string" || setId === "" || seen.has(setId)) continue;
      seen.add(setId);
      sets.push({ setId, scope: scope === "every" ? "every" : "base" });
    }
  }
  const cards = Array.isArray(o.cards)
    ? [...new Set(o.cards.filter((c): c is string => typeof c === "string" && c !== ""))]
    : [];
  return { v: 1, sets, cards };
}

let defaultStore: VersionedStore | null = null;
function store(given?: VersionedStore): VersionedStore {
  if (given) return given;
  defaultStore ??= new VersionedStore();
  return defaultStore;
}

export function readGoals(given?: VersionedStore): GoalsState {
  try {
    return parseGoals(store(given).read<unknown>(GOALS_KEY, (_v): _v is unknown => true, null));
  } catch {
    return parseGoals(null);
  }
}

export function writeGoals(state: GoalsState, given?: VersionedStore): boolean {
  try {
    return store(given).write(GOALS_KEY, state);
  } catch {
    return false;
  }
}

export function isChasing(state: GoalsState, setId: string): boolean {
  return state.sets.some((s) => s.setId === setId);
}

/** The stored target of a chased set, or null when it is not chased. */
export function chaseScope(state: GoalsState, setId: string): ChaseScope | null {
  return state.sets.find((s) => s.setId === setId)?.scope ?? null;
}

export function isWanted(state: GoalsState, cardId: string): boolean {
  return state.cards.includes(cardId);
}

/** Want one card. Pure; wanting it twice keeps one entry. */
export function wantCard(state: GoalsState, cardId: string): GoalsState {
  return isWanted(state, cardId) ? state : { ...state, cards: [...state.cards, cardId] };
}

export function unwantCard(state: GoalsState, cardId: string): GoalsState {
  return { ...state, cards: state.cards.filter((c) => c !== cardId) };
}

/** Start chasing a set (or change its scope). Pure: returns the new state. */
export function chaseSet(state: GoalsState, setId: string, scope: ChaseScope = "base"): GoalsState {
  const rest = state.sets.filter((s) => s.setId !== setId);
  return { ...state, sets: [...rest, { setId, scope }] };
}

export function unchaseSet(state: GoalsState, setId: string): GoalsState {
  return { ...state, sets: state.sets.filter((s) => s.setId !== setId) };
}
