import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Sheet } from "./disclosure.tsx";
import { Field } from "./field.tsx";
import { Stack } from "./layout.tsx";
import { Chip } from "./data.tsx";

/** The phone's modal panel from the bottom edge. Focus is trapped; Escape closes. */
const meta = {
  title: "v2/Primitives/Sheet",
  component: Sheet,
  args: {
    open: true,
    label: "Pick a card",
    onClose: fn(),
    children: (
      <Stack gap={3}>
        <h2>Pick a card</h2>
        <Field label="Search this set" type="search" placeholder="Search this set" />
        <Stack gap={2}>
          <Chip onPress={() => {}}>Emberkit</Chip>
          <Chip onPress={() => {}}>Tidepup</Chip>
        </Stack>
      </Stack>
    ),
  },
  globals: { viewport: { value: "phone390", isRotated: false } },
} satisfies Meta<typeof Sheet>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
export const Closed: Story = { args: { open: false } };

export const Toggle: Story = {
  render: function Render(args) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Open sheet
        </button>
        <Sheet {...args} open={open} onClose={() => setOpen(false)} />
      </>
    );
  },
};
