import type { Meta, StoryObj } from "@storybook/react-vite";
import { Select } from "./select.tsx";

const options = (
  <>
    <option value="sbs">Storybook Sampler</option>
    <option value="dmo">Demo Expansion</option>
    <option value="fix">Fixture Promos</option>
  </>
);

/** A dropdown drawn to match `Field`; the list that drops down stays the platform's. */
const meta = {
  title: "v2/Primitives/Select",
  component: Select,
  args: { label: "Set", children: options, defaultValue: "sbs" },
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Disabled: Story = { args: { disabled: true } };
export const Empty: Story = {
  args: { children: <option value="">No sets yet</option>, defaultValue: "" },
};
