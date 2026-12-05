import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { TextPromptModal } from "./TextPromptModal.tsx";
import { LayoutModeProvider } from "../app/contexts.tsx";

/** Browser text entry dialog (phone and desktop). */
const meta = {
  title: "v1/Dialogs/TextPromptModal",
  component: TextPromptModal,
  args: {
    request: { title: "Search cards", placeholder: "Pokémon name or number" },
    onSubmit: fn(),
    onCancel: fn(),
  },
  decorators: [
    (Story) => (
      <LayoutModeProvider mode="web">
        <Story />
      </LayoutModeProvider>
    ),
  ],
} satisfies Meta<typeof TextPromptModal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Prefilled: Story = {
  args: { request: { title: "Rename binder", placeholder: "Binder name", initialValue: "Trade binder" } },
};
