import { describe, expect, it, vi } from 'vitest';
import { browserVersion } from '../../../src/shared/diagnostics-report';
import {
  BROWSER,
  BROWSER_NAME,
  CHROME_SHORTCUTS_URL,
  browserName,
  clipboardKeys,
  openShortcutSettings,
  restrictLocalStorage,
  restrictedHosts,
  restrictedPagesText,
  shortcutsPageText,
} from '../../../src/shared/platform';
import { pageSupport } from '../../../src/shared/sites';

const FIREFOX_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:155.0) Gecko/20100101 Firefox/155.0';

describe('platform (Phase 6a)', () => {
  it('the unit tests run as the Chrome build, so its text stays as it was', () => {
    expect(BROWSER).toBe('chrome');
    expect(BROWSER_NAME).toBe('Chrome');
    expect(restrictedPagesText()).toBe(
      "Chrome doesn't let extensions work on browser pages, the Web Store or PDFs.",
    );
    expect(shortcutsPageText()).toBe("Chrome's shortcuts page");
  });

  it('FFX-11: text names Firefox in the Firefox build', () => {
    expect(browserName('firefox')).toBe('Firefox');
    expect(restrictedPagesText('firefox')).toMatch(/^Firefox doesn't let extensions work/);
    expect(restrictedPagesText('firefox')).toContain('addons.mozilla.org');
    expect(shortcutsPageText('firefox')).toContain('Manage Extension Shortcuts');
    for (const text of [restrictedPagesText('firefox'), shortcutsPageText('firefox')])
      expect(text).not.toMatch(/Chrome|Web Store/);
  });

  it('FFX-11: diagnostics name Firefox and its version', () => {
    expect(browserVersion(FIREFOX_UA)).toBe('Firefox 155.0');
  });

  it("FFX-08: addons.mozilla.org and Mozilla's other restricted domains are restricted in Firefox", () => {
    for (const host of restrictedHosts('firefox'))
      expect(pageSupport(`https://${host}/page`, 'firefox')).toBe('restricted');
    expect(pageSupport('https://addons.mozilla.org/en-US/firefox/', 'firefox')).toBe('restricted');
    expect(pageSupport('https://accounts.firefox.com/', 'firefox')).toBe('restricted');
    // Firefox's own pages, reader view, the PDF viewer and view-source: aren't http(s).
    for (const url of [
      'about:addons',
      'about:reader?url=https%3A%2F%2Fexample.com%2F',
      'moz-extension://0d6c8b3e-1111-4c2e-9a1f-000000000000/options.html',
      'view-source:https://example.com/',
      'resource://pdf.js/web/viewer.html',
    ])
      expect(pageSupport(url, 'firefox')).toBe('restricted');
  });

  it("FFX-08: Chrome's store is an ordinary site in Firefox, and Mozilla's in Chrome", () => {
    expect(pageSupport('https://chromewebstore.google.com/', 'firefox')).toBe('ok');
    expect(pageSupport('https://chrome.google.com/webstore/detail/x', 'firefox')).toBe('ok');
    expect(pageSupport('https://addons.mozilla.org/', 'chrome')).toBe('ok');
    expect(pageSupport('https://chromewebstore.google.com/', 'chrome')).toBe('restricted');
    expect(pageSupport('https://chromewebstore.google.com/')).toBe('restricted');
  });

  it('FFX-05: Firefox opens its shortcuts page with commands.openShortcutSettings, Chrome with a tab', async () => {
    const firefox = {
      tabs: { create: vi.fn(() => Promise.resolve({})) },
      commands: { openShortcutSettings: vi.fn(async () => {}) },
    };
    await openShortcutSettings('firefox', firefox);
    expect(firefox.commands.openShortcutSettings).toHaveBeenCalledOnce();
    expect(firefox.tabs.create).not.toHaveBeenCalled();

    const chrome = { tabs: { create: vi.fn(() => Promise.resolve({})) }, commands: {} };
    await openShortcutSettings('chrome', chrome);
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: CHROME_SHORTCUTS_URL });
  });

  it('FFX-01: storage.local is hidden from content scripts where the browser can do it', async () => {
    const chrome = { setAccessLevel: vi.fn(async () => {}) };
    await expect(restrictLocalStorage(chrome)).resolves.toBe(true);
    expect(chrome.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
    // Firefox has no setAccessLevel: nothing to call, and the key lives elsewhere.
    await expect(restrictLocalStorage({})).resolves.toBe(false);
  });
});

describe('clipboardKeys (Phase 6d)', () => {
  it('CLP-11: Cmd on a Mac, Ctrl elsewhere', () => {
    const mac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
    const macFirefox =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:155.0) Gecko/20100101 Firefox/155.0';
    const windows =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
    expect(clipboardKeys(mac)).toEqual({ copy: 'Cmd+C', paste: 'Cmd+V' });
    expect(clipboardKeys(macFirefox)).toEqual({ copy: 'Cmd+C', paste: 'Cmd+V' });
    expect(clipboardKeys(windows)).toEqual({ copy: 'Ctrl+C', paste: 'Ctrl+V' });
    expect(clipboardKeys(FIREFOX_UA)).toEqual({ copy: 'Ctrl+C', paste: 'Ctrl+V' });
    expect(clipboardKeys('')).toEqual({ copy: 'Ctrl+C', paste: 'Ctrl+V' });
    // Without an argument it reads the runtime's own user agent.
    expect(clipboardKeys().paste).toMatch(/^(Ctrl|Cmd)\+V$/);
  });
});
