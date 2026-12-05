import type { StorybookConfig } from "@storybook/react-vite";

/*
 * Card art goes straight to its `src` in stories. The app routes images through
 * a resizing CDN (utils/image.ts); every story uses synthetic data-URI art, and
 * sending that to a third party would be both pointless and a network call a
 * story must never make. Vite copies VITE_* from process.env into
 * import.meta.env, and an empty value is the documented "proxy off" switch.
 */
process.env.VITE_IMAGE_PROXY = "";

const config: StorybookConfig = {
  framework: { name: "@storybook/react-vite", options: {} },
  stories: ["../src/**/*.stories.@(ts|tsx)"],
  addons: ["@storybook/addon-a11y"],
  core: { disableTelemetry: true },
  /*
   * The app's vite.config.ts sets `base` from VITE_BASE and a dev proxy to the
   * live API on 8787, and Vite copies public/ into the output. None belongs here: Storybook emits relative asset paths
   * (so the build works under /components/cardlens/), and a story has no API.
   */
  viteFinal: (cfg, { configType }) => {
    if (configType === "PRODUCTION") cfg.base = "./";
    if (cfg.server) delete cfg.server.proxy;
    // public/ is the app's (card index, camera check, Pages redirects); none of it is a story's.
    cfg.publicDir = false;
    return cfg;
  },
};

export default config;
