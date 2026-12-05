import type { Meta, StoryObj } from "@storybook/react-vite";
import { Panel } from "./surfaces.tsx";
import { Chip, Money } from "./data.tsx";
import { Row, Stack } from "./layout.tsx";
import { Skeleton } from "./skeleton.tsx";

/** A bounded region of content with an optional heading and aside. */
const meta = {
  title: "v2/Primitives/Panel",
  component: Panel,
  args: {
    title: "Collection value",
    aside: <Chip tone="gold">Up today</Chip>,
    children: (
      <Stack gap={2}>
        <Money value={1284.52} />
        <p>Across 412 printings in 9 sets.</p>
      </Stack>
    ),
  },
} satisfies Meta<typeof Panel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Raised: Story = { args: { tone: "raised" } };
export const Quiet: Story = { args: { tone: "quiet" } };
export const NoTitle: Story = { args: { title: undefined, aside: undefined } };

export const Loading: Story = {
  args: {
    children: (
      <div aria-busy="true">
        <Stack gap={2}>
          <Skeleton height="2em" />
          <Skeleton height="1em" />
        </Stack>
      </div>
    ),
  },
};

export const Empty: Story = {
  args: {
    aside: undefined,
    children: <p>Nothing here yet. Mark a card as owned and its value shows up here.</p>,
  },
};

export const Nested: Story = {
  render: () => (
    <Panel title="Binders" tone="raised">
      <Row gap={3} wrap>
        <Panel title="Trade binder" headingLevel={3}>
          <Money value={88.1} />
        </Panel>
        <Panel title="Starters" headingLevel={3}>
          <Money value={undefined} absentLabel="Unpriced" />
        </Panel>
      </Row>
    </Panel>
  ),
};
