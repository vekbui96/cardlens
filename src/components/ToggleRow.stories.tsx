import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ToggleRow } from "./ToggleRow.tsx";

/** A focusable on/off row (role=switch) outside a FocusList. */
const meta = {
  title: "v1/Controls/ToggleRow",
  component: ToggleRow,
  args: {
    label: "Collect mode",
    hint: "Pinch marks a card owned",
    on: false,
    focused: false,
    onActivate: fn(),
  },
} satisfies Meta<typeof ToggleRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {};
export const On: Story = { args: { on: true } };
export const Focused: Story = { args: { focused: true } };
export const NoHint: Story = { args: { hint: undefined } };
