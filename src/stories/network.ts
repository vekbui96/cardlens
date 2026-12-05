/**
 * Storybook only: make every network call a story could make fail, loudly.
 *
 * Stories render with synthetic data and data-URI art. A component that reaches
 * for the CardLens API, a card catalog or the image CDN is a story bug (or a
 * component that should take its data as props), and a silent success against
 * the live server would be worse: e.g. a sync push from a story would write into
 * the real collection. So fetch, XHR and beacons are replaced, not mocked
 * per-URL — there is no URL a story is allowed to reach.
 *
 * Never imported by the app.
 */
export function blockNetwork(): void {
  const refuse = (what: string, url: string) => {
    const message = `Storybook blocks network access (${what} ${url}). Stories must use synthetic data.`;
    console.error(message);
    return new TypeError(message);
  };

  window.fetch = (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return Promise.reject(refuse("fetch", url));
  };

  if (typeof navigator.sendBeacon === "function") {
    navigator.sendBeacon = (url: string | URL) => {
      refuse("sendBeacon", String(url));
      return false;
    };
  }

  class BlockedXHR extends XMLHttpRequest {
    override open(method: string, url: string | URL): void {
      throw refuse(`XHR ${method}`, String(url));
    }
  }
  window.XMLHttpRequest = BlockedXHR;
}
