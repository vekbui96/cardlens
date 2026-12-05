import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Card } from "./surfaces.tsx";
import { CardArt } from "./CardArt.tsx";
import { Chip, Money } from "./data.tsx";
import { Grid, Row, Stack } from "./layout.tsx";
import { SAMPLE_CARDS } from "../../stories/fixtures.ts";

const card = SAMPLE_CARDS[0]!;

function Tile({ index = 0 }: { index?: number }) {
  const c = SAMPLE_CARDS[index]!;
  return (
    <Stack gap={2}>
      <CardArt src={c.imageSmall} name={c.name} decorative />
      <Row justify="space-between">
        <span>{c.name}</span>
        <Money value={c.marketPrice} />
      </Row>
      <Row gap={1}>
        <Chip>#{c.collectorNumber}</Chip>
        {c.rarity ? <Chip tone="accent">{c.rarity}</Chip> : null}
      </Row>
    </Stack>
  );
}

/**
 * A pressable surface: a button with `onPress`, a link with `href`, and inert
 * (no hover, no pointer) with neither. The card tile on set pages and shelves.
 */
const meta = {
  title: "v2/Primitives/Card",
  component: Card,
  args: { children: <Tile />, label: `Open ${card.name}`, onPress: fn() },
  // One card at tile width; the grid story opts out with `wide`.
  decorators: [
    (Story, { parameters }) =>
      parameters.wide ? (
        <Story />
      ) : (
        <div style={{ maxWidth: "14em" }}>
          <Story />
        </div>
      ),
  ],
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Selected: Story = { args: { selected: true } };

export const AsLink: Story = { args: { href: "#card-demo-1" } };

/** No `onPress`, no `href`: rendered inert, because a surface that looks pressable and is not lies. */
export const Inert: Story = { args: { onPress: undefined, label: undefined } };

export const CardTileGrid: Story = {
  parameters: { wide: true },
  render: (args) => (
    <Grid min="pocket">
      {SAMPLE_CARDS.slice(0, 8).map((c, i) => (
        <Card key={c.id} label={`Open ${c.name}`} onPress={args.onPress} selected={i === 2}>
          <Tile index={i} />
        </Card>
      ))}
    </Grid>
  ),
};
