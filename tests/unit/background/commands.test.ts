import { describe, expect, it } from 'vitest';
import {
  type CommandTab,
  type CommandsDeps,
  MENU_ID,
  MENU_TITLE,
  createCommands,
  createMenus,
  DICTIONARY_MENU_ID,
  DICTIONARY_MENU_TITLE,
} from '../../../src/background/commands';
import { CONTENT_SCRIPT_FILE } from '../../../src/background/sites';
import { createTestHook } from '../../../src/background/test-hook';
import { createLogger } from '../../../src/shared/log';
import type { Push } from '../../../src/shared/messages';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

interface Frame {
  nib: boolean;
  focused?: boolean;
  /** Chrome refuses injection here (cross-origin frame, restricted page). */
  locked?: boolean;
}

function setup(
  frames: Record<number, Frame>,
  options: { popupFails?: boolean; settings?: CommandsDeps['settings'] } = {},
) {
  const sent: { message: Push; frameId: number | undefined }[] = [];
  const injected: number[] = [];
  const popups: (number | undefined)[] = [];
  const log = createLogger();
  const deps: CommandsDeps = {
    tabs: {
      sendMessage: (_tabId, message, opts) => {
        sent.push({ message, frameId: opts?.frameId });
        if (opts?.frameId !== undefined) {
          return frames[opts.frameId]?.nib
            ? Promise.resolve({ handled: true })
            : Promise.reject(new Error('Receiving end does not exist.'));
        }
        const withNib = Object.values(frames).filter((f) => f.nib);
        if (withNib.length === 0) return Promise.reject(new Error('Receiving end does not exist.'));
        return Promise.resolve(withNib.some((f) => f.focused) ? { handled: true } : undefined);
      },
      query: () => Promise.resolve([{ id: 9, url: 'https://news.test/a', windowId: 1 }]),
    },
    scripting: {
      executeScript: ({ target, files }) => {
        expect(files).toEqual([CONTENT_SCRIPT_FILE]);
        const frameId = target.frameIds[0] ?? -1;
        const frame = frames[frameId];
        if (!frame || frame.locked) return Promise.reject(new Error('Cannot access contents'));
        injected.push(frameId);
        frame.nib = true;
        return Promise.resolve([]);
      },
    },
    openPopup: (windowId) => {
      popups.push(windowId);
      return options.popupFails ? Promise.reject(new Error('no window')) : Promise.resolve();
    },
    extensionOrigin: 'chrome-extension://nibid/',
    ...(options.settings ? { settings: options.settings } : {}),
    log,
  };
  return { commands: createCommands(deps), sent, injected, popups, log };
}

const TAB: CommandTab = { id: 4, url: 'https://news.test/story', windowId: 2 };

describe('open-panel command and context menu', () => {
  it('the focused frame that runs Nib answers the hotkey', async () => {
    const { commands, sent, injected } = setup({ 0: { nib: true, focused: true } });
    expect(await commands.openPanel(TAB, 'command')).toBe('opened');
    expect(sent).toEqual([
      {
        message: { type: 'panel.toggle', source: 'command', target: 'focused' },
        frameId: undefined,
      },
    ]);
    expect(injected).toEqual([]);
  });

  it('an enabled site whose focused frame has no Nib falls back to the top frame', async () => {
    const { commands, sent, injected } = setup({
      0: { nib: true },
      5: { nib: false, focused: true },
    });
    expect(await commands.openPanel(TAB, 'command')).toBe('opened');
    expect(sent.at(-1)).toEqual({
      message: { type: 'panel.toggle', source: 'command', target: 'this' },
      frameId: 0,
    });
    expect(injected).toEqual([]);
  });

  it('PRV-01: on a site that is not enabled, Nib is injected into the top frame only when you act (activeTab)', async () => {
    const { commands, injected, sent } = setup({ 0: { nib: false }, 3: { nib: false } });
    expect(injected).toEqual([]);
    expect(await commands.openPanel(TAB, 'command')).toBe('injected');
    expect(injected).toEqual([0]);
    expect(sent.at(-1)?.frameId).toBe(0);
  });

  it('EXT-07: a page where scripts cannot run opens the popup instead', async () => {
    const { commands, sent, injected, popups } = setup({ 0: { nib: false } });
    for (const url of ['chrome://settings/', 'https://chromewebstore.google.com/detail/x']) {
      expect(await commands.openPanel({ id: 1, url, windowId: 7 }, 'command')).toBe('popup');
    }
    expect(sent).toEqual([]);
    expect(injected).toEqual([]);
    expect(popups).toEqual([7, 7]);
  });

  // Phase 6d changed this case on purpose: it opened the popup.
  it('FLD-18, CLP-01: on a canvas editor (Google Docs) Nib goes into the top frame only and opens the clipboard panel', async () => {
    const { commands, popups, injected, sent } = setup({ 0: { nib: false }, 3: { nib: false } });
    const docs = { id: 1, url: 'https://docs.google.com/document/d/abc/edit', windowId: 3 };
    expect(await commands.openPanel(docs, 'command')).toBe('injected');
    expect(injected).toEqual([0]);
    expect(popups).toEqual([]);
    // Straight to the top frame: no message to "the focused frame" first.
    expect(sent.every((s) => s.frameId === 0)).toBe(true);
    expect(sent.at(-1)?.message).toEqual({
      type: 'panel.toggle',
      source: 'command',
      target: 'this',
    });
  });

  it('CLP-01: "Rewrite with Nib" on a canvas editor goes to the top frame too, whichever frame you clicked', async () => {
    const { commands, injected, sent } = setup({ 0: { nib: false }, 3: { nib: false } });
    const sheet = { id: 1, url: 'https://docs.google.com/spreadsheets/d/abc/edit', windowId: 3 };
    expect(await commands.openPanel(sheet, 'menu', 3)).toBe('injected');
    expect(injected).toEqual([0]);
    expect(sent.at(-1)).toEqual({
      message: { type: 'panel.toggle', source: 'menu', target: 'this' },
      frameId: 0,
    });
  });

  it('CLP-08, CLP-12: once Nib runs there (or the site is yours), the top frame is asked again; its frames never', async () => {
    const { commands, injected, sent } = setup({
      0: { nib: true },
      // Google Docs' hidden text box, focused: Nib runs nothing there.
      3: { nib: true, focused: true },
    });
    const figma = { id: 1, url: 'https://www.figma.com/design/abc/Name', windowId: 3 };
    expect(await commands.openPanel(figma, 'command')).toBe('opened');
    expect(await commands.openPanel(figma, 'command')).toBe('opened');
    expect(injected).toEqual([]);
    expect(sent.map((s) => s.frameId)).toEqual([0, 0]);
  });

  it('CLP-13: when the browser refuses the injection on a canvas editor, the popup opens', async () => {
    const { commands, popups } = setup({ 0: { nib: false, locked: true } });
    const docs = { id: 1, url: 'https://docs.google.com/presentation/d/abc/edit', windowId: 6 };
    expect(await commands.openPanel(docs, 'command')).toBe('popup');
    expect(popups).toEqual([6]);
    const failing = setup({ 0: { nib: false, locked: true } }, { popupFails: true });
    expect(await failing.commands.openPanel(docs, 'command')).toBe('failed');
  });

  it('EXT-07: when Chrome refuses the injection (URL hidden), the popup opens', async () => {
    const { commands, popups } = setup({ 0: { nib: false, locked: true } });
    expect(await commands.openPanel({ id: 1, windowId: 8 }, 'command')).toBe('popup');
    expect(popups).toEqual([8]);
  });

  it('reports failure when even the popup cannot open', async () => {
    const { commands } = setup({ 0: { nib: false, locked: true } }, { popupFails: true });
    expect(await commands.openPanel({ id: 1 }, 'command')).toBe('failed');
    expect(await commands.openPanel({}, 'command')).toBe('failed');
  });

  it("Nib's practice page runs Nib itself: it is asked, never injected", async () => {
    const practice = { id: 3, url: 'chrome-extension://nibid/practice.html', windowId: 4 };
    const running = setup({ 0: { nib: true, focused: true } });
    expect(await running.commands.openPanel(practice, 'command')).toBe('opened');
    expect(await running.commands.openPanel(practice, 'menu', 0)).toBe('opened');
    expect(running.injected).toEqual([]);
    expect(running.sent.map((s) => s.message)).toEqual([
      { type: 'panel.toggle', source: 'command', target: 'focused' },
      { type: 'panel.toggle', source: 'menu', target: 'this' },
    ]);

    // Another Nib page (Options) has no panel: the popup opens.
    const options = setup({ 0: { nib: false } });
    const page = { id: 3, url: 'chrome-extension://nibid/options.html', windowId: 4 };
    expect(await options.commands.openPanel(page, 'command')).toBe('popup');
    expect(options.injected).toEqual([]);
    expect(options.popups).toEqual([4]);
  });

  it('a tab without an ID opens the popup', async () => {
    const { commands, popups } = setup({});
    expect(await commands.openPanel({ windowId: 5 }, 'command')).toBe('popup');
    expect(popups).toEqual([5]);
  });

  it('the context menu targets the frame you right-clicked in', async () => {
    const { commands, sent, injected } = setup({ 0: { nib: true }, 6: { nib: false } });
    expect(await commands.openPanel(TAB, 'menu', 6)).toBe('injected');
    expect(injected).toEqual([6]);
    expect(sent[0]).toEqual({
      message: { type: 'panel.toggle', source: 'menu', target: 'this' },
      frameId: 6,
    });
  });

  it('a frame Nib cannot enter falls back to the top frame', async () => {
    const { commands, sent } = setup({ 0: { nib: true }, 6: { nib: false, locked: true } });
    expect(await commands.openPanel(TAB, 'menu', 6)).toBe('opened');
    expect(sent.at(-1)?.frameId).toBe(0);
  });

  it('the context menu in the top frame asks it directly', async () => {
    const { commands, sent } = setup({ 0: { nib: true } });
    expect(await commands.openPanel(TAB, 'menu', 0)).toBe('opened');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.frameId).toBe(0);
  });

  it('a reply other than { handled: true } counts as unanswered', async () => {
    const { commands, injected } = setup({ 0: { nib: false } });
    // The focused ask resolves undefined only when some frame runs Nib; none does here.
    expect(await commands.openPanel(TAB, 'command')).toBe('injected');
    expect(injected).toEqual([0]);
  });

  it('logs the outcome as metadata only', async () => {
    const { commands, log } = setup({ 0: { nib: true, focused: true } });
    await commands.openPanel(TAB, 'command');
    expect(log.entries().at(-1)).toMatchObject({
      event: 'command',
      meta: { kind: 'command.opened' },
    });
  });

  it('onCommand: open-panel uses the given tab, or the active tab', async () => {
    const { commands, sent } = setup({ 0: { nib: true, focused: true } });
    expect(await commands.onCommand('open-panel', TAB)).toBe('opened');
    expect(await commands.onCommand('open-panel')).toBe('opened');
    expect(sent).toHaveLength(2);
  });

  it('onCommand: an unknown command only logs', async () => {
    const { commands, sent, log } = setup({ 0: { nib: true, focused: true } });
    expect(await commands.onCommand('something-else', TAB)).toBeNull();
    expect(sent).toEqual([]);
    expect(log.entries().at(-1)?.meta).toEqual({ kind: 'something-else' });
  });

  it('OVL-15: next-issue asks the focused frame for a card and never injects', async () => {
    const { commands, sent, injected, log } = setup({ 0: { nib: true, focused: true } });
    expect(await commands.onCommand('next-issue', TAB)).toBe('shown');
    expect(sent).toEqual([{ message: { type: 'issue.next' }, frameId: undefined }]);
    expect(log.entries().at(-1)?.meta).toEqual({ kind: 'next-issue.shown' });
    // The active tab when Chrome gives none.
    expect(await commands.onCommand('next-issue')).toBe('shown');

    // No frame answered (nothing underlined, or no focused field).
    const idle = setup({ 0: { nib: true, focused: false } });
    expect(await idle.commands.onCommand('next-issue', TAB)).toBe('none');
    // No Nib in the tab, or a tab without an ID: nothing is injected.
    const none = setup({ 0: { nib: false } });
    expect(await none.commands.onCommand('next-issue', TAB)).toBe('none');
    expect(await none.commands.nextIssue({})).toBe('none');
    expect(none.injected).toEqual([]);
    expect(injected).toEqual([]);
  });

  it('onCommand: a tab Chrome gives without an ID or window opens the popup', async () => {
    const { commands, popups } = setup({});
    expect(await commands.onCommand('open-panel', {})).toBe('popup');
    expect(popups).toEqual([undefined]);
  });
});

describe('context menu item', () => {
  it('is recreated cleanly on install and update', async () => {
    const calls: string[] = [];
    const created: unknown[] = [];
    await createMenus({
      removeAll: () => {
        calls.push('removeAll');
        return Promise.resolve();
      },
      create: (props) => {
        calls.push('create');
        created.push(props);
      },
    });
    expect(calls).toEqual(['removeAll', 'create', 'create']);
    expect(created).toEqual([
      { id: MENU_ID, title: MENU_TITLE, contexts: ['editable', 'selection'] },
      // Task 4.3: only for selected text.
      { id: DICTIONARY_MENU_ID, title: DICTIONARY_MENU_TITLE, contexts: ['selection'] },
    ]);
  });
});

describe('E2E test hook', () => {
  it('finds the tab by URL prefix and runs the command or the menu', async () => {
    const { commands, sent } = setup({ 0: { nib: true, focused: true } });
    const hook = createTestHook(
      commands,
      () => Promise.resolve([{ id: 1, url: 'https://a.test/' }, { id: 2 }, TAB]),
      { executeScript: () => Promise.resolve([]) },
    );
    expect(await hook.command('open-panel', 'https://news.test/')).toBe('opened');
    expect(await hook.menu('https://news.test/')).toBe('opened');
    expect(sent.at(-1)).toMatchObject({ frameId: 0, message: { source: 'menu' } });
    await expect(hook.menu('https://none.test/')).rejects.toThrow('no tab');
  });

  it("calls the content script's hook in every frame and keeps the frames that answered", async () => {
    const { commands } = setup({ 0: { nib: true, focused: true } });
    const injected: unknown[] = [];
    const hook = createTestHook(
      commands,
      () => Promise.resolve([TAB, { url: 'https://x.test/' }]),
      {
        async executeScript(injection) {
          injected.push(injection.target, injection.args);
          // The injected function itself, run against a fake isolated world.
          Object.assign(globalThis, {
            nibTestContent: {
              echo: (v: unknown) => v,
              fail: () => {
                throw new Error('no adapter 3');
              },
            },
          });
          const here = await injection.func(...injection.args);
          const failed = await injection.func('fail', []);
          Reflect.deleteProperty(globalThis, 'nibTestContent');
          const missing = await injection.func(...injection.args);
          return [
            { frameId: 0, result: here },
            { frameId: 2, result: failed },
            { frameId: 3, result: missing },
            { frameId: 4 },
          ];
        },
      },
    );
    expect(await hook.content('https://news.test/', 'echo', 42)).toEqual([
      { frameId: 0, result: 42 },
      { frameId: 2, error: 'Error: no adapter 3' },
    ]);
    expect(injected).toEqual([{ tabId: TAB.id, allFrames: true }, ['echo', [42]]]);
    await expect(hook.content('https://x.test/', 'echo')).rejects.toThrow('no id');
  });
});

describe('toggle-site command (task 4.10)', () => {
  async function withSites(sites: Record<string, { live: boolean }>) {
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    await settings.update((current) => ({
      ...current,
      sites: Object.fromEntries(
        Object.entries(sites).map(([origin, { live }]) => [
          origin,
          { live, formality: 'neutral' as const },
        ]),
      ),
    }));
    return settings;
  }

  it('USR-04: flips live checking on an enabled site and tells the page', async () => {
    const settings = await withSites({ 'https://news.test': { live: true } });
    const { commands, sent, popups, log } = setup({ 0: { nib: true } }, { settings });
    expect(await commands.onCommand('toggle-site', TAB)).toBe('off');
    expect((await settings.get()).sites['https://news.test']).toEqual({
      live: false,
      formality: 'neutral',
    });
    expect(sent).toEqual([{ message: { type: 'live.toggled', on: false }, frameId: 0 }]);
    expect(log.entries().at(-1)?.meta).toEqual({ kind: 'toggle-site.off' });
    // The active tab when Chrome gives none; a page without Nib still flips.
    expect(await commands.onCommand('toggle-site')).toBe('on');
    expect((await settings.get()).sites['https://news.test']?.live).toBe(true);
    expect(popups).toEqual([]);
  });

  it('a site Nib is not on yet, or a page Chrome keeps to itself, opens the popup', async () => {
    const settings = await withSites({ 'https://mail.test': { live: true } });
    const { commands, popups, sent, log } = setup({}, { settings });
    expect(await commands.onCommand('toggle-site', TAB)).toBe('popup');
    expect(
      await commands.onCommand('toggle-site', { id: 5, url: 'chrome://settings', windowId: 3 }),
    ).toBe('popup');
    expect(popups).toEqual([2, 3]);
    expect(sent).toEqual([]);
    expect(log.entries().at(-1)?.meta).toEqual({ kind: 'toggle-site.popup' });
    expect((await settings.get()).sites).toEqual({
      'https://mail.test': { live: true, formality: 'neutral' },
    });
  });

  it('says so when Chrome will not open the popup; without settings nothing happens', async () => {
    const settings = await withSites({});
    const failing = setup({}, { settings, popupFails: true });
    expect(await failing.commands.onCommand('toggle-site', TAB)).toBe('failed');
    const bare = setup({});
    expect(await bare.commands.onCommand('toggle-site', TAB)).toBe('failed');
    expect(bare.popups).toEqual([]);
  });
});
