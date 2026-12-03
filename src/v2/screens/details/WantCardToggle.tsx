import { useState } from "react";
import { Chip } from "../../primitives/index.ts";
import { isWanted, readGoals, unwantCard, wantCard, writeGoals } from "../../../storage/goals.ts";
import styles from "./CardDetailsScreen.module.css";

const OFF = "+ Want";
const ON = "✓ Wanted";

/**
 * "Want": mark one card as wanted, whether or not its set is collected. A
 * device-local goal, listed on the Want list; never synced.
 *
 * Both labels occupy the same cell and only one is visible, so the button is the
 * same width either way and nothing beside or below it moves when tapped.
 */
export function WantCardToggle({ cardId }: { cardId: string }) {
  const [wanted, setWanted] = useState(() => isWanted(readGoals(), cardId));
  const [lastCardId, setLastCardId] = useState(cardId);
  if (lastCardId !== cardId) {
    setLastCardId(cardId);
    setWanted(isWanted(readGoals(), cardId));
  }

  const flip = () => {
    const goals = readGoals();
    const next = isWanted(goals, cardId) ? unwantCard(goals, cardId) : wantCard(goals, cardId);
    // A write that fails leaves the button saying what is actually stored.
    if (writeGoals(next)) setWanted(isWanted(next, cardId));
  };

  return (
    <Chip onPress={flip} pressed={wanted} tone={wanted ? "accent" : "default"} label={wanted ? ON : OFF}>
      <span className={styles.wantLabel}>
        <span className={wanted ? styles.wantHidden : undefined}>{OFF}</span>
        <span className={wanted ? undefined : styles.wantHidden}>{ON}</span>
      </span>
    </Chip>
  );
}
