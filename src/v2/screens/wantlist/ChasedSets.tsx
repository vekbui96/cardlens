import { screenToPath } from "../../../app/screenUrl.ts";
import { Card, Meter, Panel, Stack } from "../../primitives/index.ts";
import type { SectionKind } from "./WantSetSection.tsx";
import { wantSetLine, type WantSet } from "./wantList.ts";
import styles from "./wantlist.module.css";

export interface ChasedRow {
  setId: string;
  setName: string;
  kind: SectionKind;
  want: WantSet | null;
}

/** A set's part of the priced total, or null when nothing in it is priced (never guessed). */
function shareLine(want: WantSet, total: number, partial: boolean): string | null {
  if (want.priced === 0 || total <= 0) return null;
  const pct = Math.round((want.total / total) * 100);
  return `${pct < 1 ? "Under 1%" : `${pct}%`} of the total${partial ? " so far" : ""}`;
}

const PENDING: Record<Exclude<SectionKind, "ready">, string> = {
  loading: "Loading…",
  error: "Could not be loaded. Retry it below.",
  unknown: "Cost to finish is not known yet.",
};

/**
 * The sets being chased: how far along each is, what finishing it would cost and
 * how much of the Want list's total that is. With nothing chased, it says what a
 * goal does and where to start.
 */
export function ChasedSets({
  rows,
  total,
  partial,
}: {
  rows: readonly ChasedRow[];
  /** The priced total of every listed set loaded so far (USD). */
  total: number;
  /** Some sets are still loading or failed, so `total` is not the whole of it. */
  partial: boolean;
}) {
  return (
    <Panel title="Chased sets" headingLevel={2}>
      {rows.length === 0 ? (
        <Stack gap={3}>
          <p className={styles.meta}>
            Chase a set to keep it on your want list, even before you own a card from it. Open a set and tap
            “Chase this set”.
          </p>
          <Card href={`#${screenToPath({ name: "collection" })}`} pad={2}>
            <span className={styles.goalLink}>Open Collection</span>
          </Card>
        </Stack>
      ) : (
        <ul className={styles.list}>
          {rows.map((row) => (
            <li key={row.setId}>
              <ChasedRowCard row={row} total={total} partial={partial} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ChasedRowCard({ row, total, partial }: { row: ChasedRow; total: number; partial: boolean }) {
  const { setId, setName, kind, want } = row;
  const ready = kind === "ready" && want && want.size ? want : null;
  const owned = ready ? ready.size! - ready.missing : 0;
  const share = ready ? shareLine(ready, total, partial) : null;
  return (
    <Card href={`#${screenToPath({ name: "set", setId, setName })}`} pad={3}>
      <Stack gap={2}>
        {ready ? (
          <Meter value={owned / ready.size!} label={setName} detail={`${owned} of ${ready.size} cards`} />
        ) : (
          <span className={styles.name}>{setName}</span>
        )}
        <p className={styles.meta}>
          {ready
            ? [
                ready.target === "base" ? "Base set" : "Every card",
                ready.missing === 0 ? "Complete" : `To finish: ${wantSetLine(ready)}`,
                ready.missing === 0 ? null : share,
              ]
                .filter(Boolean)
                .join(" · ")
            : PENDING[kind === "ready" ? "unknown" : kind]}
        </p>
      </Stack>
    </Card>
  );
}
