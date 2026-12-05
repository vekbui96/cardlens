import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ErrorNotice } from "./errorNotice.tsx";

/** The one way a v2 screen says "that did not load, and here is the retry". */
const meta = {
  title: "v2/Primitives/ErrorNotice",
  component: ErrorNotice,
  args: {
    title: "Prices did not load",
    children: "The price service did not answer.",
    stillWorks: "Your collection and binders still work offline.",
    onRetry: fn(),
  },
} satisfies Meta<typeof ErrorNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
/** A retry in flight: "Trying again…", and it cannot be pressed twice. */
export const Retrying: Story = { args: { busy: true } };
/** No title: a bordered block that sits inside another panel. */
export const Inline: Story = { args: { title: undefined, stillWorks: undefined } };
