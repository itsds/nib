import { describe, expect, it, vi } from 'vitest';
import { type CommandsDeps, createCommands, createMenus } from '../../../src/background/commands';
import { createLogger } from '../../../src/shared/log';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

/** A Firefox tab where Nib runs nowhere yet. Records each call, in order. */
function firefox(options: { popupFails?: boolean } = {}) {
  const calls: string[] = [];
  const openPopup = vi.fn(() => {
    calls.push('openPopup');
    return options.popupFails
      ? Promise.reject(new Error('openPopup requires a user gesture'))
      : Promise.resolve();
  });
  const deps: CommandsDeps = {
    tabs: {
      sendMessage: vi.fn(() => {
        calls.push('sendMessage');
        return Promise.reject(new Error('Could not establish connection.'));
      }),
      query: vi.fn(() => {
        calls.push('query');
        return Promise.resolve([]);
      }),
    },
    scripting: {
      executeScript: vi.fn(() => {
        calls.push('executeScript');
        return Promise.reject(new Error('Missing host permission for the tab'));
      }),
    },
    openPopup,
    extensionOrigin: 'moz-extension://0d6c8b3e-1111-4c2e-9a1f-000000000000/',
    log: createLogger(),
    browser: 'firefox',
  };
  return { deps, calls, openPopup, commands: createCommands(deps) };
}

describe('hotkeys and the popup in Firefox (task 6a.5)', () => {
  it('FFX-06: on a restricted page the hotkey opens the popup at once, before anything is awaited', async () => {
    for (const url of [
      'about:addons',
      'https://addons.mozilla.org/en-US/firefox/',
      'about:reader?url=https%3A%2F%2Fnews.test%2F',
    ]) {
      const { openPopup, calls, commands } = firefox();
      const pending = commands.onCommand('open-panel', { id: 3, url, windowId: 5 });
      // Firefox before 149 opens the popup only straight from the hotkey's handler.
      expect(openPopup).toHaveBeenCalledWith(5);
      expect(calls).toEqual(['openPopup']);
      expect(await pending).toBe('popup');
    }
  });

  it('FFX-06: when Firefox refuses the popup, nothing else happens and nothing breaks', async () => {
    const { calls, commands } = firefox({ popupFails: true });
    const url = 'https://addons.mozilla.org/en-US/firefox/addon/x/';
    expect(await commands.openPanel({ id: 3, url, windowId: 5 }, 'command')).toBe('failed');
    expect(calls).toEqual(['openPopup']);
  });

  it('FFX-06: toggle-site on a site Nib is not on tries the popup; refused, it reports failure', async () => {
    const mem = memoryStorage();
    const { deps, calls } = firefox({ popupFails: true });
    const commands = createCommands({ ...deps, settings: createSettingsStore(mem.area) });
    expect(await commands.toggleSite({ id: 3, url: 'https://news.test/a', windowId: 5 })).toBe(
      'failed',
    );
    expect(calls).toEqual(['openPopup']);
  });

  it("FFX-08: Chrome's Web Store is an ordinary page in Firefox: Nib is offered there through activeTab", async () => {
    const { calls, commands } = firefox();
    const url = 'https://chromewebstore.google.com/detail/x';
    // Injection is refused here (no access in this test), so the popup is the fallback.
    expect(await commands.openPanel({ id: 3, url, windowId: 5 }, 'command')).toBe('popup');
    expect(calls).toContain('executeScript');
  });

  it('both context menu items are created the same way in Firefox', async () => {
    const created: { id: string; contexts: string[] }[] = [];
    await createMenus({
      removeAll: () => Promise.resolve(),
      create: (properties) => created.push(properties),
    });
    expect(created.map((item) => [item.id, item.contexts])).toEqual([
      ['nib-rewrite', ['editable', 'selection']],
      ['nib-dictionary', ['selection']],
    ]);
  });
});
