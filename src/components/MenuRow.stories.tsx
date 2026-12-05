import type { Meta, StoryObj } from "@storybook/react-vite";
import { MenuRow } from "./MenuRow.tsx";

/** A FocusList row: a label and an optional hint. */
const meta = {
  title: "v1/Controls/MenuRow",
  component: MenuRow,
  args: { label: "Binders", hint: "3 binders" },
} satisfies Meta<typeof MenuRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const NoHint: Story = { args: { hint: undefined } };
