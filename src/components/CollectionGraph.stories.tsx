import type { Meta, StoryObj } from "@storybook/react-vite";
import { CollectionGraph } from "./CollectionGraph.tsx";
import { sampleStamps } from "../stories/fixtures.ts";

/** Printings owned over time (counts, not value: the app never knew past prices). */
const meta = {
  title: "v1/Collection/CollectionGraph",
  component: CollectionGraph,
  args: { stamps: sampleStamps(Date.now()) },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "40em" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CollectionGraph>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Empty: Story = { args: { stamps: [] } };
export const CustomTitle: Story = { args: { title: "Cards this season" } };
