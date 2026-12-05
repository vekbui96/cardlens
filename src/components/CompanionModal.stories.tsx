import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { InputProvider } from "../app/contexts.tsx";
import { CompanionModal } from "./CompanionModal.tsx";
import { CompanionClient, type CompanionSession } from "../services/companion/client.ts";

/**
 * Stand-ins for the relay client. A story never talks to the companion relay:
 * each one resolves, hangs or fails on its own.
 */
class WaitingClient extends CompanionClient {
  constructor() {
    super("storybook://companion");
  }
  override async createSession(): Promise<CompanionSession> {
    return { sessionId: "demo", code: "K7QX", expiresAt: Date.now() + 600_000 };
  }
  override waitForInput(): Promise<string | null> {
    return new Promise(() => {});
  }
}

class ConnectingClient extends WaitingClient {
  override createSession(): Promise<CompanionSession> {
    return new Promise(() => {});
  }
}

class FailingClient extends WaitingClient {
  override async createSession(): Promise<CompanionSession> {
    throw new Error("Relay unavailable");
  }
}

/** Type on your phone: shows a short code; the value arrives through the relay. */
const meta = {
  title: "v1/Dialogs/CompanionModal",
  component: CompanionModal,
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
} satisfies Meta<typeof CompanionModal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Waiting: Story = { args: { client: new WaitingClient() } };
export const Connecting: Story = { args: { client: new ConnectingClient() } };
export const Failed: Story = { name: "Error", args: { client: new FailingClient() } };
