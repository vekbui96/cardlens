import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FocusList } from "./FocusList.tsx";
import { MenuRow } from "./MenuRow.tsx";

interface Item {
  label: string;
  hint?: string;
}

const ITEMS: Item[] = [
  { label: "Search", hint: "By name or number" },
  { label: "Sets", hint: "Browse every set" },
  { label: "Binders" },
  { label: "Scan", hint: "Use the camera" },
];

function Menu({ items, focusIndex }: { items: Item[]; focusIndex: number }) {
  const [focus, setFocus] = useState(focusIndex);
  return (
    <FocusList
      items={items}
      focusIndex={focus}
      ariaLabel="Home menu"
      getKey={(item) => item.label}
      renderItem={(item) => <MenuRow label={item.label} {...(item.hint ? { hint: item.hint } : {})} />}
      onActivate={setFocus}
    />
  );
}

/** The glasses' listbox: one focus ring, scrolled into view by focus, not by the user. Click a row to move it. */
const meta = {
  title: "v1/Controls/FocusList",
  component: Menu,
  args: { items: ITEMS, focusIndex: 1 },
} satisfies Meta<typeof Menu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const FirstFocused: Story = { args: { focusIndex: 0 } };
export const Empty: Story = { args: { items: [], focusIndex: 0 } };
