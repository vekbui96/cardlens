import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton } from "./skeleton.tsx";
import { Grid, ScreenReaderOnly, Stack } from "./layout.tsx";

/** The loading placeholder. Decorative; the container carries the one "Loading…" sentence. */
const meta = {
  title: "v2/Primitives/Skeleton",
  component: Skeleton,
  args: { height: "3em" },
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const LoadingList: Story = {
  render: () => (
    <div aria-busy="true">
      <ScreenReaderOnly>Loading cards…</ScreenReaderOnly>
      <Stack gap={2}>
        <Skeleton height="1.5em" />
        <Skeleton height="1.5em" />
        <Skeleton height="1.5em" />
      </Stack>
    </div>
  ),
};

export const LoadingGrid: Story = {
  render: () => (
    <div aria-busy="true">
      <ScreenReaderOnly>Loading binders…</ScreenReaderOnly>
      <Grid min="pocket">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} height="14em" />
        ))}
      </Grid>
    </div>
  ),
};
