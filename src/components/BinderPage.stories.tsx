import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { BinderPageView } from "./BinderPage.tsx";
import { cardArt, ownsMost, priceForSlot, samplePage } from "../stories/fixtures.ts";
import type { BinderPage } from "../models/binderLayout.ts";

/** One side of a binder page: the pockets, owned vs wanted, prices, trade marks. */
const meta = {
  title: "v1/Binders/BinderPage",
  component: BinderPageView,
  args: {
    page: samplePage([0, 1, 2, 4, 5, 7]),
    format: "9",
    owns: ownsMost,
    pageNumber: 1,
    onSlotClick: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "36em" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof BinderPageView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Selected: Story = { args: { selectedIndex: 4 } };
export const WithPrices: Story = { args: { priceFor: priceForSlot } };
export const Empty: Story = { args: { page: { slots: {} } } };
/** No `onSlotClick`: a read-only binder, pockets are not buttons. */
export const ReadOnly: Story = { args: { onSlotClick: undefined } };

export const TradeList: Story = {
  args: {
    trade: true,
    onSlotClick: undefined,
    priceFor: priceForSlot,
    page: samplePage([0, 1, 2, 3, 4, 5], (i) =>
      i === 1 ? { quantity: 3, condition: "LP" } : i === 4 ? { condition: "NM" } : {},
    ),
  },
};

const withImage: BinderPage = {
  slots: {
    ...samplePage([0, 2, 3]).slots,
    1: { kind: "image", src: cardArt("Divider", 210), label: "Section divider" },
  },
};
export const CustomImageSlot: Story = { args: { page: withImage } };

export const FourPocket: Story = { args: { format: "4", page: samplePage([0, 1, 3]) } };
export const TwelvePocket: Story = { args: { format: "12", page: samplePage([0, 1, 2, 3, 5, 8, 11]) } };
export const SixteenPocket: Story = {
  args: { format: "16", page: samplePage([0, 1, 2, 3, 4, 5, 6, 7, 9, 12, 15]) },
};
