import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Chip } from "./data.tsx";
import { Row } from "./layout.tsx";

/** A badge, or with `onPress` a real toggle button with a 44px target. */
const meta = {
  title: "v2/Primitives/Chip",
  component: Chip,
  args: { children: "Reverse holo" },
} satisfies Meta<typeof Chip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Accent: Story = { args: { tone: "accent", children: "Owned" } };
export const Warn: Story = { args: { tone: "warn", children: "Not synced" } };
export const Gold: Story = { args: { tone: "gold", children: "Complete" } };

export const Button: Story = { args: { onPress: fn(), pressed: false, label: "Toggle reverse holo" } };
export const ButtonPressed: Story = { args: { onPress: fn(), pressed: true, label: "Toggle reverse holo" } };
export const ButtonDisabled: Story = { args: { onPress: fn(), disabled: true } };

export const AllTones: Story = {
  render: () => (
    <Row gap={2} wrap>
      <Chip>Default</Chip>
      <Chip tone="accent">Accent</Chip>
      <Chip tone="warn">Warn</Chip>
      <Chip tone="gold">Gold</Chip>
      <Chip onPress={() => {}} pressed>
        Pressed
      </Chip>
      <Chip onPress={() => {}} disabled>
        Disabled
      </Chip>
    </Row>
  ),
};
