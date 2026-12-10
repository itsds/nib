import { browser } from 'wxt/browser';

/**
 * The browser a build is for (docs/PLAN.md, Phase 6a). WXT sets
 * `import.meta.env.BROWSER` to `firefox` in `wxt build -b firefox` (its
 * FIREFOX flag is the string "false" under Vitest, so it is not used); every other build,
 * and the unit tests, are Chrome's, so Chrome's behaviour and text stay as
 * they were. Functions take the browser as a parameter, defaulting to the
 * build's, so the unit tests can check both.
 */
export type BrowserKind = 'chrome' | 'firefox';

export const BROWSER: BrowserKind = import.meta.env.BROWSER === 'firefox' ? 'firefox' : 'chrome';

/** The browser's name where Nib's text names it (FFX-11). */
export function browserName(kind: BrowserKind = BROWSER): 'Chrome' | 'Firefox' {
  return kind === 'firefox' ? 'Firefox' : 'Chrome';
}

/** `Chrome's` or `Firefox's`. */
export function browserPossessive(kind: BrowserKind = BROWSER): string {
  return `${browserName(kind)}'s`;
}

/** The same, with a typographic apostrophe, for text that uses them. */
export function browserPossessiveCurly(kind: BrowserKind = BROWSER): string {
  return `${browserName(kind)}’s`;
}

/** The build's browser name, for text (FFX-11). */
export const BROWSER_NAME = browserName();

/** Why the popup can't work on this page (EXT-07, FFX-08). */
export function restrictedPagesText(kind: BrowserKind = BROWSER): string {
  return kind === 'firefox'
    ? "Firefox doesn't let extensions work on its own pages, addons.mozilla.org, reader view or PDFs."
    : "Chrome doesn't let extensions work on browser pages, the Web Store or PDFs.";
}

export const RESTRICTED_PAGES = restrictedPagesText();

/** Where hotkeys are changed, for "choose it on …" (EXT-10, FFX-05). */
export function shortcutsPageText(kind: BrowserKind = BROWSER): string {
  return kind === 'firefox'
    ? "Firefox's shortcuts page (Add-ons and themes, the gear menu, Manage Extension Shortcuts)"
    : "Chrome's shortcuts page";
}

export const SHORTCUTS_PAGE = shortcutsPageText();

/** Chrome's page for extension hotkeys. Only an extension can open it. */
export const CHROME_SHORTCUTS_URL = 'chrome://extensions/shortcuts';

/**
 * Hosts where the browser runs no extension at all (EXT-07, FFX-08). Chrome:
 * its Web Store and Edge's add-ons site. Firefox: the default of its
 * `extensions.webextensions.restrictedDomains` preference (addons.mozilla.org,
 * Mozilla accounts and support, and their CDNs).
 */
export function restrictedHosts(kind: BrowserKind = BROWSER): readonly string[] {
  return kind === 'firefox' ? FIREFOX_RESTRICTED_HOSTS : CHROME_RESTRICTED_HOSTS;
}

const CHROME_RESTRICTED_HOSTS = ['chromewebstore.google.com', 'microsoftedge.microsoft.com'];

const FIREFOX_RESTRICTED_HOSTS = [
  'accounts-static.cdn.mozilla.net',
  'accounts.firefox.com',
  'addons.cdn.mozilla.net',
  'addons.mozilla.org',
  'api.accounts.firefox.com',
  'content.cdn.mozilla.net',
  'discovery.addons.mozilla.org',
  'install.mozilla.org',
  'oauth.accounts.firefox.com',
  'profile.accounts.firefox.com',
  'support.mozilla.org',
  'sync.services.mozilla.com',
];

/** What the browser can do that the other can't, as far as Nib cares. */
interface ShortcutsApi {
  tabs: { create(properties: { url: string }): Promise<unknown> };
  commands: { openShortcutSettings?: () => Promise<void> };
}

/**
 * Open the browser's page for extension hotkeys (EXT-10, FFX-05): Chrome's
 * `chrome://extensions/shortcuts`, or Firefox's "Manage Extension Shortcuts"
 * in about:addons, which only `commands.openShortcutSettings` can open.
 */
export async function openShortcutSettings(
  kind: BrowserKind = BROWSER,
  api: ShortcutsApi = browser as unknown as ShortcutsApi,
): Promise<void> {
  if (kind === 'firefox' && api.commands.openShortcutSettings) {
    await api.commands.openShortcutSettings();
    return;
  }
  await api.tabs.create({ url: CHROME_SHORTCUTS_URL });
}

/** The parts of `storage.local` that only Chrome has. */
interface AccessLevelArea {
  setAccessLevel?: (access: { accessLevel: 'TRUSTED_CONTEXTS' }) => Promise<void>;
}

/**
 * Hide `storage.local` from content scripts where the browser can (PLAN 3.10,
 * rule 1). Chrome can; Firefox has no `setAccessLevel` at all, so there the
 * key never goes into `storage.local` (FFX-01). Resolves to whether it did.
 */
export async function restrictLocalStorage(area: AccessLevelArea): Promise<boolean> {
  if (typeof area.setAccessLevel !== 'function') return false;
  await area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  return true;
}

/**
 * The copy and paste keys as your computer names them, for the clipboard
 * panel's steps (Phase 6d, CLP-11): Cmd on a Mac, Ctrl elsewhere. Reads the
 * browser's user agent only, never the page.
 */
export function clipboardKeys(userAgent: string = globalThis.navigator?.userAgent ?? ''): {
  copy: string;
  paste: string;
} {
  return /Macintosh|Mac OS X|iPhone|iPad/.test(userAgent)
    ? { copy: 'Cmd+C', paste: 'Cmd+V' }
    : { copy: 'Ctrl+C', paste: 'Ctrl+V' };
}
