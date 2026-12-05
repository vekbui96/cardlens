import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { InputProvider } from "../app/contexts.tsx";
import { LetterPickerModal } from "./LetterPickerModal.tsx";

/** On-glasses text entry: an A–Z grid driven by swipes and pinches (arrows / Enter / Esc). */
const meta = {
  title: "v1/Dialogs/LetterPickerModal",
  component: LetterPickerModal,
  args: {
    request: { title: "Search cards", placeholder: "Name" },
    onSubmit: fn(),
    onCancel: fn(),
  },
  globals: { shell: "glasses", viewport: { value: "glasses600", isRotated: false } },
  // The glasses' gesture adapter: arrows, Enter and Escape work in the canvas.
  decorators: [
    (Story) => (
      <InputProvider>
        <Story />
      </InputProvider>
    ),
  ],
} satisfies Meta<typeof LetterPickerModal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithSuggestions: Story = {
  args: { request: { title: "Search cards", placeholder: "Name", initialValue: "PI" } },
};
export const WithPhoneKey: Story = { args: { onUsePhone: fn() } };
