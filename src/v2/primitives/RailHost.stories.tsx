import type { Meta, StoryObj } from "@storybook/react-vite";
import { RailHost } from "./disclosure.tsx";
import { Panel } from "./surfaces.tsx";
import { Grid } from "./layout.tsx";
import { CardArt } from "./CardArt.tsx";
import { SAMPLE_CARDS } from "../../stories/fixtures.ts";

/** Main content with a side rail on wide windows. A shut rail takes zero width. */
const meta = {
  title: "v2/Primitives/RailHost",
  component: RailHost,
  args: {
    open: true,
    label: "Binder settings",
    rail: (
      <Panel title="Binder settings" headingLevel={3}>
        <p>Format, cover and trade options.</p>
      </Panel>
    ),
    children: (
      <Grid min="pocket">
        {SAMPLE_CARDS.slice(0, 9).map((c) => (
          <CardArt key={c.id} src={c.imageSmall} name={c.name} />
        ))}
      </Grid>
    ),
  },
  globals: { viewport: { value: "desktop1440", isRotated: false } },
} satisfies Meta<typeof RailHost>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
export const Closed: Story = { args: { open: false } };
