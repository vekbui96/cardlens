import { useState } from "react";
import { Chip } from "../../primitives/index.ts";
import { chaseSet, isChasing, readGoals, unchaseSet, writeGoals } from "../../../storage/goals.ts";

/**
 * "Chase this set": a device-local goal. On means the set is one the collector
 * is working toward (the want list reads it in a later slice). Stored on this
 * device only, never synced. Starts as a base-set goal.
 */
export function ChaseSetToggle({ setId }: { setId: string }) {
  const [chasing, setChasing] = useState(() => isChasing(readGoals(), setId));
  const [lastSetId, setLastSetId] = useState(setId);
  // The set switcher keeps this component mounted: re-read when the set changes.
  if (lastSetId !== setId) {
    setLastSetId(setId);
    setChasing(isChasing(readGoals(), setId));
  }

  const flip = () => {
    const goals = readGoals();
    const next = isChasing(goals, setId) ? unchaseSet(goals, setId) : chaseSet(goals, setId);
    writeGoals(next);
    setChasing(isChasing(next, setId));
  };

  return (
    <Chip onPress={flip} pressed={chasing} tone={chasing ? "accent" : "default"}>
      {chasing ? "Chasing this set" : "Chase this set"}
    </Chip>
  );
}
