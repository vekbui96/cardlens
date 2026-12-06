import { useEffect, useRef, useState } from "react";
import { screenToPath } from "../../../app/screenUrl.ts";
import { finishLabel } from "../../../models/finishes.ts";
import { copyLink } from "../../../web/handOverLink.ts";
import { Chip, Money, Panel, Stack, UNPRICED } from "../../primitives/index.ts";
import {
  amount,
  budgetLine,
  hiddenPicks,
  parseBudget,
  pickedTotal,
  shoppingText,
  unloadedLine,
  unloadedPicks,
  NOTHING_WAITING,
  type ShoppingEntry,
  type ShoppingList,
  type WaitingSources,
} from "./shopping.ts";
import { holdShoppingMemory, readShoppingMemory } from "./shoppingMemory.ts";
import { shoppingCsvFileName, shoppingToCsv } from "./shoppingCsv.ts";
import styles from "./wantlist.module.css";

/** BOM first so Excel reads it as UTF-8, as for the owned-cards file. */
function downloadCsv(list: ShoppingList, notLoaded: readonly string[]): void {
  const blob = new Blob(["﻿" + shoppingToCsv(list, notLoaded)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = shoppingCsvFileName(new Date());
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * The Want list as something to shop from: most expensive first, tick what you
 * are buying, watch it against a budget. Budget and ticks are not stored; they
 * are held in memory until the page is reloaded.
 */
export function ShoppingView({
  list,
  all = list,
  notLoaded,
  ready,
  canCopy = ready,
  waiting = NOTHING_WAITING,
}: {
  list: ShoppingList;
  /** The list before the Set and rarity filters: what ticks are counted against. */
  all?: ShoppingList;
  /** Names of what could not be loaded, so the copied list says so. */
  notLoaded: readonly string[];
  ready: boolean;
  /** What is listed has settled, even if the whole list is not `ready`. */
  canCopy?: boolean;
  /** What has not arrived, so a tick on it is not passed off as counted. */
  waiting?: WaitingSources;
}) {
  const [typed, setTyped] = useState(() => readShoppingMemory().typed);
  const [picked, setPicked] = useState(() => readShoppingMemory().picked);
  useEffect(() => holdShoppingMemory({ typed, picked }), [typed, picked]);
  const [restored] = useState(() => typed !== "" || picked.size > 0);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [text, setText] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const budget = parseBudget(typed);
  const chosen = pickedTotal(all, picked);
  const hidden = hiddenPicks(list, all, picked);
  const unloaded = unloadedPicks(all, picked, waiting);
  const count = list.priced.length + list.unpriced.length;

  const toggle = (cardId: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(cardId)) next.add(cardId);
      return next;
    });

  const copyList = async () => {
    const out = shoppingText(list, picked, budget, notLoaded, all, unloaded);
    setText(out);
    const ok = await copyLink(out);
    setCopy(ok ? "copied" : "failed");
    clearTimeout(timer.current);
    if (ok) timer.current = setTimeout(() => setCopy("idle"), 2500);
  };

  return (
    <Stack gap={3}>
      <label className={styles.control}>
        <span className={styles.controlLabel}>Shopping budget (USD)</span>
        <input
          className={styles.select}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="e.g. 150"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </label>
      {/* data-singles-filter: the list passed in has its single wanted cards filtered too. */}
      <div role="status" data-singles-filter="set-rarity" data-restored={restored || undefined}>
        <p className={styles.headline} data-testid="shopping-total">
          Picked: {chosen.count} {chosen.count === 1 ? "card" : "cards"}, {amount(chosen.total)}
        </p>
        {hidden > 0 ? <p className={styles.meta}>{hidden} picked hidden by filters</p> : null}
        {unloaded > 0 ? <p className={styles.meta}>{unloadedLine(unloaded)}</p> : null}
        <p className={styles.meta} data-testid="shopping-budget">
          {budget !== null
            ? budgetLine(budget, chosen.total, unloaded > 0)
            : typed.trim()
              ? "Type a dollar amount, like 150 or 150.50"
              : "No budget set"}
        </p>
      </div>

      {canCopy && count > 0 ? (
        <div className={styles.chips}>
          <Chip onPress={() => void copyList()}>
            {copy === "copied" ? "Shopping list copied" : "Copy shopping list"}
          </Chip>
          <Chip
            onPress={() => downloadCsv(list, notLoaded)}
            {...(notLoaded.length > 0 ? { label: "Download CSV, partial list" } : {})}
          >
            Download CSV
          </Chip>
        </div>
      ) : null}
      {canCopy && count > 0 && notLoaded.length > 0 ? (
        <p className={styles.meta}>Partial list: {notLoaded.join(", ")} could not be loaded</p>
      ) : null}
      {copy === "failed" ? (
        <div role="alert">
          <p className={styles.meta}>Copy failed: select and copy the list below.</p>
          <textarea
            className={styles.select}
            readOnly
            rows={8}
            value={text}
            aria-label="Shopping list text"
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
      ) : null}

      {list.priced.length > 0 ? (
        <Panel
          title="By price"
          headingLevel={2}
          aside={<span className={styles.meta}>{amount(list.total)} in all</span>}
        >
          <ul className={styles.list}>
            {list.priced.map((e) => (
              <li key={e.cardId}>
                <label className={styles.pick}>
                  <input
                    className={styles.check}
                    type="checkbox"
                    checked={picked.has(e.cardId)}
                    onChange={() => toggle(e.cardId)}
                  />
                  <EntryText entry={e} />
                  <span className={styles.price}>
                    <Money value={e.price} absentLabel={UNPRICED} />
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {list.unpriced.length > 0 ? (
        <Panel
          title="Unpriced"
          headingLevel={2}
          aside={<span className={styles.meta}>{list.unpriced.length} not in the total</span>}
        >
          <ul className={styles.list}>
            {list.unpriced.map((e) => (
              <li key={e.cardId}>
                <a className={styles.pick} href={`#${screenToPath({ name: "details", cardId: e.cardId })}`}>
                  <EntryText entry={e} />
                  <span className={styles.price}>
                    <Money value={null} absentLabel={UNPRICED} />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {ready && count === 0 ? (
        <Panel title="Nothing to shop for" headingLevel={2}>
          <p className={styles.meta}>No missing or wanted card is listed with these filters.</p>
        </Panel>
      ) : null}
    </Stack>
  );
}

function EntryText({ entry }: { entry: ShoppingEntry }) {
  return (
    <span className={styles.text}>
      <span className={styles.name}>{entry.name}</span>
      <span className={styles.detail}>
        {[entry.setName, `#${entry.collectorNumber}`, finishLabel(entry.finish)].filter(Boolean).join(" · ")}
      </span>
    </span>
  );
}
