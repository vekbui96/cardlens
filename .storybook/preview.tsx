import { useLayoutEffect, type ReactNode } from "react";
import type { Decorator, Preview } from "@storybook/react-vite";
import "../src/styles/global.css";
import "../src/v2/designSystem.ts";
import "../src/v2/tokens.css";
import "../src/v2/shell/reset.css";
import { blockNetwork } from "../src/stories/network.ts";

// Before any story renders: a story never reaches the CardLens API, the card
// catalogs or the image CDN. Anything that tries fails loudly instead.
blockNetwork();

/**
 * CardLens has two presentation layers, and the stories follow them:
 *
 * - `v2/…` is the rebuild. One theme (dark, on `[data-ui="v2"]`); there is no
 *   light theme to switch to.
 * - `v1/…` is the shipped UI. It is themed by SHELL rather than by light/dark:
 *   `web` (phone and browser, styles/web-theme.css) and `glasses` (the 600x600
 *   additive display, where black is transparent). The toolbar switches them.
 */
function V2Root({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-ui", "v2");
    return () => root.removeAttribute("data-ui");
  }, []);
  return (
    <div data-ui="v2" style={{ padding: "1.5em", minHeight: "100vh" }}>
      {children}
    </div>
  );
}

const withShell: Decorator = (Story, context) => {
  if (context.title.startsWith("v2/")) {
    return (
      <V2Root>
        <Story />
      </V2Root>
    );
  }
  const shell = context.globals.shell === "glasses" ? "glasses" : "web";
  return (
    <div data-shell={shell} style={{ padding: "1.5em", width: "100%", minHeight: "100vh" }}>
      <Story />
    </div>
  );
};

const preview: Preview = {
  decorators: [withShell],
  globalTypes: {
    shell: {
      description: "v1 shell theme: web (phone/browser) or glasses (600x600 additive display)",
      toolbar: {
        title: "v1 shell",
        icon: "mirror",
        items: [
          { value: "web", title: "Web (phone / browser)" },
          { value: "glasses", title: "Glasses (600×600)" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { shell: "web" },
  parameters: {
    layout: "fullscreen",
    viewport: {
      options: {
        phone390: { name: "Phone 390", styles: { width: "390px", height: "844px" }, type: "mobile" },
        desktop1440: { name: "Desktop 1440", styles: { width: "1440px", height: "900px" }, type: "desktop" },
        glasses600: { name: "Glasses 600", styles: { width: "600px", height: "600px" }, type: "other" },
      },
    },
    // Findings show in the a11y panel; they do not fail the build yet.
    a11y: { test: "todo" },
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
  },
};

export default preview;
