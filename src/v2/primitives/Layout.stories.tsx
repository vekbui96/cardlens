import type { Meta, StoryObj } from "@storybook/react-vite";
import { Grid, Row, ScreenReaderOnly, Stack } from "./layout.tsx";
import { Chip } from "./data.tsx";
import { Panel } from "./surfaces.tsx";

/** Stack (a column), Row (a line), Grid (auto-fill columns of card width), ScreenReaderOnly. */
const meta = {
  title: "v2/Primitives/Layout",
  component: Stack,
  args: { gap: 3, children: null },
} satisfies Meta<typeof Stack>;

export default meta;
type Story = StoryObj<typeof meta>;

const box = (label: string) => (
  <Panel tone="raised" pad={2}>
    {label}
  </Panel>
);

export const StackColumn: Story = {
  render: (args) => (
    <Stack gap={args.gap}>
      {box("One")}
      {box("Two")}
      {box("Three")}
    </Stack>
  ),
};

export const RowLine: Story = {
  render: () => (
    <Row gap={2} justify="space-between">
      {box("Left")}
      {box("Right")}
    </Row>
  ),
};

export const RowWrap: Story = {
  render: () => (
    <Row gap={2} wrap>
      {Array.from({ length: 14 }, (_, i) => (
        <Chip key={i}>Chip {i + 1}</Chip>
      ))}
    </Row>
  ),
};

/** auto-fill: a single tile stays tile-sized instead of stretching full-bleed. */
export const GridOneItem: Story = {
  render: () => <Grid min="pocket">{box("Only binder")}</Grid>,
};

export const GridMany: Story = {
  render: () => (
    <Grid min="pocket">
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i}>{box(`Tile ${i + 1}`)}</div>
      ))}
    </Grid>
  ),
};

export const ScreenReaderText: Story = {
  render: () => (
    <p>
      Visible text.
      <ScreenReaderOnly> Only a screen reader hears this.</ScreenReaderOnly>
    </p>
  ),
};
