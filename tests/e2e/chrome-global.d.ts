import type { browser } from '@wxt-dev/browser';

/**
 * Callbacks passed to `page.evaluate` and `serviceWorker.evaluate` run inside
 * the extension, where the `chrome` global exists. This declares it for the
 * type checker only; the E2E files never use it in Node.
 *
 * `developerPrivate` is what chrome://extensions itself uses. Tests call it
 * from that page to grant or revoke site access and to reload Nib.
 */
interface DeveloperPrivate {
  addHostPermission(extensionId: string, host: string): Promise<void>;
  removeHostPermission(extensionId: string, host: string): Promise<void>;
  updateProfileConfiguration(update: { inDeveloperMode: boolean }): Promise<void>;
  reload(extensionId: string, options: { failQuietly: boolean }): Promise<void>;
}

declare global {
  const chrome: typeof browser & { developerPrivate: DeveloperPrivate };
}
