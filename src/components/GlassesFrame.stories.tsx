import type { Meta, StoryObj } from "@storybook/react-vite";
import { GlassesFrame } from "./GlassesFrame.tsx";
import { Screen } from "./Screen.tsx";
import { CardRow } from "./CardRow.tsx";
import { SAMPLE_CARDS } from "../stories/fixtures.ts";

const screen = (
  <Screen title="Storybook Sampler" subtitle="16 cards">
    <div>
      {SAMPLE_CARDS.slice(0, 3).map((c) => (
        <CardRow key={c.id} card={c} />
      ))}
    </div>
  </Screen>
);

/**
 * The 600x600 surface: raw on the glasses, or a desktop preview with a bezel.
 * The `web` mode is not storied: it mounts the app's real header, which needs
 * the navigation and library providers (it is a shell, not a component).
 */
const meta = {
  title: "v1/Layout/GlassesFrame",
  component: GlassesFrame,
  args: { children: screen, chrome: true },
  globals: { viewport: { value: "desktop1440", isRotated: false } },
} satisfies Meta<typeof GlassesFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Preview: Story = {};
export const PreviewWithAside: Story = { args: { aside: <p>Dev panel goes here</p> } };
export const Raw: Story = {
  args: { chrome: false },
  globals: { viewport: { value: "glasses600", isRotated: false } },
};
