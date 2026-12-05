import type { Meta, StoryObj } from "@storybook/react-vite";
import { PriceBlock } from "./PriceBlock.tsx";
import { SAMPLE_PRICES } from "../stories/fixtures.ts";

/** The details screen's price panel. Absent values say "Unavailable", never $0.00. */
const meta = {
  title: "v1/Cards/PriceBlock",
  component: PriceBlock,
  args: { prices: SAMPLE_PRICES },
} satisfies Meta<typeof PriceBlock>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Stale: Story = { args: { stale: true } };
/** No pricing at all (still loading upstream, or never priced). */
export const Unavailable: Story = { args: { prices: undefined } };
export const Partial: Story = {
  args: {
    prices: { ...SAMPLE_PRICES, lowPrice: undefined, highPrice: undefined, directLowPrice: undefined },
  },
};
