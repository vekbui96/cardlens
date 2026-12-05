import type { Meta, StoryObj } from "@storybook/react-vite";
import { CardImage } from "./CardImage.tsx";
import { BROKEN_IMAGE, SAMPLE_CARD } from "../stories/fixtures.ts";

/** v1 card art: fixed thumb/large boxes for the glasses, `fill` for web pockets. */
const meta = {
  title: "v1/Cards/CardImage",
  component: CardImage,
  args: { src: SAMPLE_CARD.imageSmall, alt: SAMPLE_CARD.name, size: "thumb" },
} satisfies Meta<typeof CardImage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Thumb: Story = {};
export const Large: Story = { args: { size: "large" } };
export const Fill: Story = {
  args: { size: "fill" },
  decorators: [
    (Story) => (
      <div style={{ width: "14em" }}>
        <Story />
      </div>
    ),
  ],
};
/** No art: a labelled placeholder, never a broken-image icon. */
export const NoImage: Story = { args: { src: undefined } };
/** Art that fails: falls through to the placeholder. */
export const Failed: Story = { name: "Error", args: { src: BROKEN_IMAGE } };
