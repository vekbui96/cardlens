import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { CardRow } from "./CardRow.tsx";
import { SAMPLE_CARDS } from "../stories/fixtures.ts";

const card = SAMPLE_CARDS[0]!;

/** One card per row: art, name, set, number, market price and printing badges. */
const meta = {
  title: "v1/Cards/CardRow",
  component: CardRow,
  args: { card },
} satisfies Meta<typeof CardRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Owned: Story = { args: { ownedFinishes: ["normal"], showFinishes: true } };
export const PrintingBadges: Story = {
  args: { showFinishes: true, ownedFinishes: ["reverse"], highlightFinish: "holo" },
};
/** Web: badges are tappable toggles. */
export const TappableBadges: Story = {
  args: { showFinishes: true, ownedFinishes: ["normal"], onToggleFinish: fn() },
};
export const NoPrice: Story = { args: { card: SAMPLE_CARDS[3]! } };
export const NoArt: Story = { args: { card: { ...card, imageSmall: undefined } } };
