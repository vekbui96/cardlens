import type { Meta, StoryObj } from "@storybook/react-vite";
import { Meter } from "./data.tsx";

/** Progress with its number beside it. Complete turns gold, and says so in words. */
const meta = {
  title: "v2/Primitives/Meter",
  component: Meter,
  args: { value: 42 / 198, label: "Storybook Sampler", detail: "42 / 198" },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "24em" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Meter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Empty: Story = { args: { value: 0, detail: "0 / 198" } };
export const Complete: Story = { args: { value: 1, detail: "198 / 198 · complete" } };
/** 0/0 from an empty set is NaN; it renders as an empty bar, never a broken one. */
export const NothingToHave: Story = { args: { value: Number.NaN, detail: "0 / 0" } };
export const LabelHidden: Story = { args: { labelHidden: true } };
