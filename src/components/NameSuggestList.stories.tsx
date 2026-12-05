import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { NameSuggestList } from "./NameSuggestList.tsx";
import type { Combobox } from "../hooks/useCombobox.ts";

function combobox(open: boolean, highlighted: number): Combobox {
  return {
    open,
    highlighted,
    listId: "demo-suggest",
    optionId: (i) => `demo-suggest-${i}`,
    inputProps: {
      role: "combobox",
      "aria-expanded": open,
      "aria-controls": "demo-suggest",
      "aria-autocomplete": "list",
      "aria-activedescendant": highlighted >= 0 ? `demo-suggest-${highlighted}` : undefined,
      onKeyDown: () => {},
      onFocus: () => {},
      onBlur: () => {},
    },
    choose: fn(),
    close: fn(),
  };
}

const SUGGESTIONS = [
  { name: "Emberkit", printings: 4 },
  { name: "Emberkit ex", printings: 2 },
  { name: "Ember Drake", printings: 1 },
];

/** The name-suggestion listbox shared by both UI versions; only class names differ. */
const meta = {
  title: "v1/Controls/NameSuggestList",
  component: NameSuggestList,
  args: {
    combobox: combobox(true, 1),
    suggestions: SUGGESTIONS,
    classes: { list: "", option: "", optionActive: "" },
  },
} satisfies Meta<typeof NameSuggestList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
export const NothingHighlighted: Story = { args: { combobox: combobox(true, -1) } };
export const Empty: Story = { args: { suggestions: [] } };
export const Closed: Story = { args: { combobox: combobox(false, -1) } };
