import { describe, expect, it } from "vitest";
import { createMemoryStorage, VersionedStore } from "./versioned.ts";
import {
  chaseSet,
  EMPTY_GOALS,
  GOALS_KEY,
  isChasing,
  parseGoals,
  readGoals,
  unchaseSet,
  writeGoals,
} from "./goals.ts";

function fresh() {
  const backend = createMemoryStorage();
  return { backend, store: new VersionedStore(backend) };
}

describe("goals storage", () => {
  it("adds a chased set with a base scope by default and removes it again", () => {
    const added = chaseSet(EMPTY_GOALS, "sv3");
    expect(added.sets).toEqual([{ setId: "sv3", scope: "base" }]);
    expect(isChasing(added, "sv3")).toBe(true);
    expect(unchaseSet(added, "sv3").sets).toEqual([]);
    expect(EMPTY_GOALS.sets).toEqual([]);
  });

  it("keeps base and every-printing scopes apart and re-chasing replaces the scope", () => {
    const s = chaseSet(chaseSet(EMPTY_GOALS, "sv3", "every"), "sv4");
    expect(s.sets).toEqual([
      { setId: "sv3", scope: "every" },
      { setId: "sv4", scope: "base" },
    ]);
    expect(chaseSet(s, "sv3", "base").sets.find((x) => x.setId === "sv3")?.scope).toBe("base");
    expect(chaseSet(s, "sv3", "base").sets).toHaveLength(2);
  });

  it("round-trips under a namespaced key that is not a cache key", () => {
    const { backend, store } = fresh();
    const state = chaseSet(EMPTY_GOALS, "sv3", "every");
    expect(writeGoals(state, store)).toBe(true);
    expect(backend.getItem(`cardlens:v1:${GOALS_KEY}`)).not.toBeNull();
    expect(GOALS_KEY.startsWith("cache:")).toBe(false);
    expect(readGoals(store)).toEqual(state);
  });

  it("reads a missing value as empty", () => {
    expect(readGoals(fresh().store)).toEqual(EMPTY_GOALS);
  });

  it("falls back to empty on corrupt JSON and on the wrong shape", () => {
    const { backend, store } = fresh();
    backend.setItem(`cardlens:v1:${GOALS_KEY}`, "{not json");
    expect(readGoals(store)).toEqual(EMPTY_GOALS);
    backend.setItem(`cardlens:v1:${GOALS_KEY}`, "42");
    expect(readGoals(store)).toEqual(EMPTY_GOALS);
  });

  it("drops bad entries and duplicates but keeps good ones", () => {
    const parsed = parseGoals({
      sets: [
        { setId: "sv3", scope: "every" },
        { setId: "sv3" },
        { setId: "" },
        null,
        { scope: "base" },
        { setId: "sv4", scope: "weird" },
      ],
      cards: ["a", "a", 3, ""],
    });
    expect(parsed.sets).toEqual([
      { setId: "sv3", scope: "every" },
      { setId: "sv4", scope: "base" },
    ]);
    expect(parsed.cards).toEqual(["a"]);
  });

  it("survives a backend that throws", () => {
    const broken = new VersionedStore({
      getItem: () => {
        throw new Error("no");
      },
      setItem: () => {
        throw new Error("no");
      },
      removeItem: () => {
        throw new Error("no");
      },
    });
    expect(readGoals(broken)).toEqual(EMPTY_GOALS);
    expect(writeGoals(EMPTY_GOALS, broken)).toBe(false);
  });
});
