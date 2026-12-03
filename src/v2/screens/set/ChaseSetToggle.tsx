import { useState } from "react";
import { Chip, ErrorNotice } from "../../primitives/index.ts";
import { chaseSet, isChasing, readGoals, unchaseSet, writeGoals } from "../../../storage/goals.ts";
import styles from "./set.module.css";

/**
 * "Chase this set": a device-local goal. On means the set is one the collector
 * is working toward (the want list reads it in a later slice). Stored on this
 * device only, never synced. Starts as a base-set goal.
 *
 * The chip only ever shows what was stored: a write that fails (full or blocked
 * storage) leaves it as it was and says so, with the same save behind Try again.
 */
export function ChaseSetToggle({ setId }: { setId: string }) {
  const [chasing, setChasing] = useState(() => isChasing(readGoals(), setId));
  /** The state that could not be saved, or null when there is nothing to report. */
  const [unsaved, setUnsaved] = useState<boolean | null>(null);
  const [lastSetId, setLastSetId] = useState(setId);
  // The set switcher keeps this component mounted: re-read when the set changes.
  if (lastSetId !== setId) {
    setLastSetId(setId);
    setChasing(isChasing(readGoals(), setId));
    setUnsaved(null);
  }

  const save = (want: boolean) => {
    const goals = readGoals();
    const next = want ? chaseSet(goals, setId) : unchaseSet(goals, setId);
    if (!writeGoals(next)) {
      setUnsaved(want);
      return;
    }
    setUnsaved(null);
    setChasing(want);
  };

  return (
    <>
      <Chip
        onPress={() => save(!isChasing(readGoals(), setId))}
        pressed={chasing}
        tone={chasing ? "accent" : "default"}
      >
        {chasing ? "Chasing this set" : "Chase this set"}
      </Chip>
      {unsaved !== null ? (
        <div className={styles.goalError}>
          <ErrorNotice onRetry={() => save(unsaved)}>Could not save this goal</ErrorNotice>
        </div>
      ) : null}
    </>
  );
}
