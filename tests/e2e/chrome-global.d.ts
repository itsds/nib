import type { browser } from '@wxt-dev/browser';

/**
 * Callbacks passed to `page.evaluate` and `serviceWorker.evaluate` run inside
 * the extension, where the `chrome` global exists. This declares it for the
 * type checker only; the E2E files never use it in Node.
 */
declare global {
  const chrome: typeof browser;
}
