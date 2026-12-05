import type { Meta, StoryObj } from "@storybook/react-vite";
import { CardArt } from "./CardArt.tsx";
import { Grid } from "./layout.tsx";
import { BROKEN_IMAGE, SAMPLE_CARDS } from "../../stories/fixtures.ts";

const card = SAMPLE_CARDS[2]!;

/** The one way v2 draws a card. It fills its container; the frame sets the size. */
const meta = {
  title: "v2/Primitives/CardArt",
  component: CardArt,
  args: { src: card.imageSmall, name: card.name, detail: "tile" },
  decorators: [
    (Story, { parameters }) =>
      parameters.wide ? (
        <Story />
      ) : (
        <div style={{ width: "12em" }}>
          <Story />
        </div>
      ),
  ],
} satisfies Meta<typeof CardArt>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** No art is the ordinary case: a face-down card that still names itself. */
export const NoArt: Story = { args: { src: undefined } };

/** The empty-pocket outline. */
export const EmptyPocket: Story = { args: { empty: true } };

/** Art that fails to load still keeps the card's shape and alt text. */
export const BrokenImage: Story = { args: { src: BROKEN_IMAGE } };

export const Decorative: Story = { args: { decorative: true } };

/** A dense grid of tiles, as a set page draws them. */
export const TileGrid: Story = {
  parameters: { wide: true },
  render: () => (
    <Grid min="pocket">
      {SAMPLE_CARDS.slice(0, 12).map((c, i) => (
        <CardArt key={c.id} src={i === 5 ? undefined : c.imageSmall} name={c.name} />
      ))}
    </Grid>
  ),
};
