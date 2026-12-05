import type { Meta, StoryObj } from "@storybook/react-vite";
import { Field } from "./field.tsx";
import { Row, Stack } from "./layout.tsx";

/** A single-line text field. It must have a name: `label`, or an `id` with a visible label. */
const meta = {
  title: "v2/Primitives/Field",
  component: Field,
  args: { label: "Search cards", placeholder: "Search cards", type: "search" },
} satisfies Meta<typeof Field>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Filled: Story = { args: { defaultValue: "Emberkit" } };
export const Disabled: Story = { args: { disabled: true, defaultValue: "Offline" } };
export const Password: Story = { args: { type: "password", label: "Sync token", placeholder: "Token" } };

export const WithVisibleLabel: Story = {
  render: () => (
    <Stack gap={1}>
      <label htmlFor="binder-name">Binder name</label>
      <Field id="binder-name" defaultValue="Trade binder" />
    </Stack>
  ),
};

/** `grow` makes the field the child that gives beside a button. */
export const InARow: Story = {
  render: () => (
    <Row gap={2}>
      <Field label="Search" type="search" placeholder="Search" grow />
      <button type="button">Go</button>
    </Row>
  ),
};
