import { useState } from "react";
import { Chip, ErrorNotice } from "../../primitives/index.ts";
import {
  chaseScope,
  chaseSet,
  readGoals,
  unchaseSet,
  writeGoals,
  type ChaseScope,
} from "../../../storage/goals.ts";
import styles from "./set.module.css";

const TARGETS: ReadonlyArray<[ChaseScope, string]> = [
  ["base", "Base set"],
  ["every", "Every card"],
];

/**
 * "Chase this set": a device-local goal. On means the set is one the collector
 * is working toward, and the want list lists it. Stored on this device only,
 * never synced. Starts as a base-set goal; a set with a separate base run also
 * offers "Every card".
 *
 * The chips only ever show what was stored: a write that fails (full or blocked
 * storage) leaves them as they were and says so, with the same save behind Try
 * again.
 */
export function ChaseSetToggle({
  setId,
  hasBaseRun = false,
  onStored,
}: {
  setId: string;
  hasBaseRun?: boolean;
  /** Told the new target after a save that worked, so the screen's figures can follow it. */
  onStored?: (scope: ChaseScope | null) => void;
}) {
  /** The stored target, or null when the set is not chased. */
  const [stored, setStored] = useState(() => chaseScope(readGoals(), setId));
  /** The target that could not be saved, or undefined when there is nothing to report. */
  const [unsaved, setUnsaved] = useState<ChaseScope | null | undefined>(undefined);
  const [lastSetId, setLastSetId] = useState(setId);
  // The set switcher keeps this component mounted: re-read when the set changes.
  if (lastSetId !== setId) {
    setLastSetId(setId);
    setStored(chaseScope(readGoals(), setId));
    setUnsaved(undefined);
  }

  const save = (want: ChaseScope | null) => {
    const goals = readGoals();
    const next = want ? chaseSet(goals, setId, want) : unchaseSet(goals, setId);
    if (!writeGoals(next)) {
      setUnsaved(want);
      return;
    }
    setUnsaved(undefined);
    setStored(want);
    onStored?.(want);
  };

  const chasing = stored !== null;

  return (
    <>
      <Chip
        onPress={() => save(chaseScope(readGoals(), setId) ? null : "base")}
        pressed={chasing}
        tone={chasing ? "accent" : "default"}
      >
        {chasing ? "Chasing this set" : "Chase this set"}
      </Chip>
      {chasing && hasBaseRun ? (
        <div role="group" aria-label="Chase target" className={styles.targets}>
          {TARGETS.map(([scope, label]) => (
            <Chip
              key={scope}
              onPress={() => save(scope)}
              pressed={stored === scope}
              tone={stored === scope ? "accent" : "default"}
            >
              {label}
            </Chip>
          ))}
        </div>
      ) : null}
      {unsaved !== undefined ? (
        <div className={styles.goalError}>
          <ErrorNotice onRetry={() => save(unsaved)}>Could not save this goal</ErrorNotice>
        </div>
      ) : null}
    </>
  );
}
