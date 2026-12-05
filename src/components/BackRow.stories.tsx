import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { BackRow } from "./BackRow.tsx";

/** The visible Back control every v1 screen owns. */
const meta = {
  title: "v1/Controls/BackRow",
  component: BackRow,
  args: { focused: false, onActivate: fn() },
} satisfies Meta<typeof BackRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
/** Glasses: the focus ring is the cursor. */
export const Focused: Story = { args: { focused: true } };
