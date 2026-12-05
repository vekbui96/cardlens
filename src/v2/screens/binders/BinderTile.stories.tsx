import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { BinderTile } from "./BinderTile.tsx";
import type { Binder } from "../../../models/binderLayout.ts";
import { Grid } from "../../primitives/index.ts";
import { ownsMost, samplePage } from "../../../stories/fixtures.ts";

const NOW = Date.UTC(2026, 11, 1);

function binder(extra: Partial<Binder> = {}): Binder {
  return {
    id: "binder-demo",
    name: "Starter binder",
    format: "9",
    pages: [samplePage([0, 1, 2, 3, 4, 5, 6]), samplePage([0, 1])],
    createdAt: NOW,
    updatedAt: NOW,
    showValue: true,
    ...extra,
  };
}

/** A binder on the shelf: cover mosaic, fill meter, optional value, two-step delete. */
const meta = {
  title: "v2/Binders/BinderTile",
  component: BinderTile,
  args: {
    binder: binder(),
    owns: ownsMost,
    summary: { total: 48.72, priced: 8, unpriced: 1, pricedCopies: 8 },
    valuesLoading: false,
    onOpen: fn(),
    onDelete: fn(),
  },
  // A tile is an <li>, so it needs a list around it; the shelf story brings its own.
  decorators: [
    (Story, { parameters }) =>
      parameters.wide ? (
        <Story />
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, maxWidth: "20em" }}>
          <Story />
        </ul>
      ),
  ],
} satisfies Meta<typeof BinderTile>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const ValueLoading: Story = { args: { summary: undefined, valuesLoading: true } };
export const NotPriced: Story = { args: { binder: binder({ showValue: false }), summary: undefined } };
export const Empty: Story = {
  args: { binder: binder({ name: "New binder", pages: [{ slots: {} }] }), summary: undefined },
};
export const Complete: Story = {
  args: {
    binder: binder({ name: "Finished page", pages: [samplePage([0, 1, 2, 3, 4, 5, 6, 7, 8])] }),
    owns: () => true,
  },
};
export const TradeBinder: Story = {
  args: { binder: binder({ name: "Trade binder", forTrade: true, format: "12" }) },
};

export const Shelf: Story = {
  parameters: { wide: true },
  render: (args) => (
    <Grid min="pocket-lg" as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      <BinderTile {...args} />
      <BinderTile {...args} binder={binder({ id: "b2", name: "Trades", forTrade: true, format: "12" })} />
      <BinderTile
        {...args}
        binder={binder({ id: "b3", name: "Empty", pages: [{ slots: {} }] })}
        summary={undefined}
      />
    </Grid>
  ),
};
