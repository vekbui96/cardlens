import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { InputProvider } from "../app/contexts.tsx";
import { ImageFullView } from "./ImageFullView.tsx";
import { BROKEN_IMAGE, SAMPLE_CARD } from "../stories/fixtures.ts";

/** Full-screen card art, closed by select, back or a click. */
const meta = {
  title: "v1/Dialogs/ImageFullView",
  component: ImageFullView,
  args: { src: SAMPLE_CARD.imageLarge, alt: SAMPLE_CARD.name, onClose: fn() },
  globals: { viewport: { value: "glasses600", isRotated: false } },
  // The glasses' gesture adapter: arrows, Enter and Escape work in the canvas.
  decorators: [
    (Story) => (
      <InputProvider>
        <Story />
      </InputProvider>
    ),
  ],
} satisfies Meta<typeof ImageFullView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const NoImage: Story = { args: { src: undefined } };
export const Failed: Story = { name: "Error", args: { src: BROKEN_IMAGE } };
