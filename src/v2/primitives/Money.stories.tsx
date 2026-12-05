import type { Meta, StoryObj } from "@storybook/react-vite";
import { Money, UNPRICED } from "./data.tsx";
import { Stack } from "./layout.tsx";

/** A price. Absent is never rendered as $0.00: an unpriced card is not a free one. */
const meta = {
  title: "v2/Primitives/Money",
  component: Money,
  args: { value: 12.48 },
} satisfies Meta<typeof Money>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Large: Story = { args: { value: 14382.07 } };
export const Loading: Story = { args: { loading: true } };
export const Unavailable: Story = { args: { value: undefined } };
export const Unpriced: Story = { args: { value: null, absentLabel: UNPRICED } };
export const Zero: Story = { args: { value: 0 } };

export const AllStates: Story = {
  render: () => (
    <Stack gap={2}>
      <Money value={0.42} />
      <Money value={1284.5} />
      <Money value={undefined} loading />
      <Money value={undefined} />
      <Money value={undefined} absentLabel={UNPRICED} />
    </Stack>
  ),
};
