import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { EmptyState, ErrorState, LoadingState } from "./States.tsx";

/** v1's loading / error / empty screens. */
const meta = {
  title: "v1/Feedback/States",
  component: LoadingState,
} satisfies Meta<typeof LoadingState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = {};
export const LoadingCustomLabel: Story = { args: { label: "Loading binders…" } };
export const Failed: Story = { name: "Error", render: () => <ErrorState onRetry={fn()} /> };
export const ErrorRetryNotFocused: Story = {
  render: () => <ErrorState message="Couldn’t reach the server" onRetry={fn()} retryFocused={false} />,
};
export const ErrorNoRetry: Story = { render: () => <ErrorState message="This set has no cards" /> };
export const Empty: Story = { render: () => <EmptyState /> };
export const EmptyCustom: Story = {
  render: () => <EmptyState title="No binders yet" hint="Create one from the Binders tab" />,
};
