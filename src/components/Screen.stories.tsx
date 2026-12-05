import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Screen } from "./Screen.tsx";
import { BackRow } from "./BackRow.tsx";
import { CardRow } from "./CardRow.tsx";
import { LoadingState } from "./States.tsx";
import { SAMPLE_CARDS } from "../stories/fixtures.ts";

/** The standard v1 screen frame: header plus body, sized to the 600x600 display. */
const meta = {
  title: "v1/Layout/Screen",
  component: Screen,
  args: {
    title: "Storybook Sampler",
    subtitle: "16 cards · 9 owned",
    children: (
      <div>
        {SAMPLE_CARDS.slice(0, 4).map((c) => (
          <CardRow key={c.id} card={c} />
        ))}
      </div>
    ),
  },
  globals: { viewport: { value: "glasses600", isRotated: false } },
} satisfies Meta<typeof Screen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const CompactHeader: Story = {
  args: { headerLeft: <BackRow focused={false} onActivate={fn()} />, headerRight: <span>9 / 16</span> },
};
export const Loading: Story = { args: { children: <LoadingState /> } };
