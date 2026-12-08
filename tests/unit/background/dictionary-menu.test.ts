import { describe, expect, it } from 'vitest';
import { createDictionaryMenu } from '../../../src/background/dictionary-menu';
import { MAX_DICTIONARY_ENTRIES } from '../../../src/shared/constants';
import { createLogger } from '../../../src/shared/log';
import type { Push } from '../../../src/shared/messages';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

function setup(options: { sendFails?: boolean } = {}) {
  const mem = memoryStorage();
  const settings = createSettingsStore(mem.area, mem.changes);
  const log = createLogger();
  const sent: { tabId: number; message: Push; options?: { frameId?: number } }[] = [];
  const menu = createDictionaryMenu({
    settings,
    log,
    tabs: {
      sendMessage: (tabId, message, opts) => {
        if (options.sendFails) return Promise.reject(new Error('no receiver'));
        sent.push({ tabId, message, ...(opts ? { options: opts } : {}) });
        return Promise.resolve();
      },
    },
  });
  return { menu, settings, log, sent };
}

describe('context menu "Add to Nib\'s dictionary" (task 4.3)', () => {
  it('USR-03: adds the selected word and tells the frame you clicked in', async () => {
    const { menu, settings, sent, log } = setup();
    expect(await menu.onClick('  Kubernettes ', { id: 7 }, 3)).toBe('added');
    expect((await settings.get()).dictionary).toEqual(['Kubernettes']);
    expect(sent).toEqual([
      {
        tabId: 7,
        message: { type: 'dictionary.result', result: 'added' },
        options: { frameId: 3 },
      },
    ]);
    // The word is never logged (PRV-04).
    expect(JSON.stringify(log.entries())).not.toMatch(/kubernettes/i);
    expect(log.entries().at(-1)?.meta).toEqual({ kind: 'menu.dictionary.added' });
  });

  it('says when the word is there already, or when the dictionary is full', async () => {
    const { menu, settings } = setup();
    await settings.update((s) => ({ ...s, dictionary: ['Nib'] }));
    expect(await menu.onClick('nib', { id: 1 })).toBe('exists');
    const full = Array.from({ length: MAX_DICTIONARY_ENTRIES }, (_, i) => `w${i}`);
    await settings.update((s) => ({ ...s, dictionary: full }));
    expect(await menu.onClick('another', { id: 1 })).toBe('full');
    expect((await settings.get()).dictionary).toHaveLength(MAX_DICTIONARY_ENTRIES);
  });

  it('refuses a selection that is not one short line, and saves nothing', async () => {
    const { menu, settings } = setup();
    expect(await menu.onClick('x'.repeat(65), { id: 1 })).toBe('invalid');
    expect(await menu.onClick('two\nlines', { id: 1 })).toBe('invalid');
    expect(await menu.onClick(undefined, undefined)).toBe('invalid');
    expect((await settings.get()).dictionary).toEqual([]);
  });

  it('works when the tab has no Nib to show a toast, or there is no tab', async () => {
    const { menu, settings } = setup({ sendFails: true });
    expect(await menu.onClick('Anthropic', { id: 2 })).toBe('added');
    expect(await menu.onClick('Claude', undefined)).toBe('added');
    expect((await settings.get()).dictionary).toEqual(['Anthropic', 'Claude']);
  });

  it('a failed save is reported as not added', async () => {
    const log = createLogger();
    const menu = createDictionaryMenu({
      settings: { update: () => Promise.reject(new Error('quota')) },
      tabs: { sendMessage: () => Promise.resolve() },
      log,
    });
    expect(await menu.onClick('Anthropic', { id: 2 })).toBe('invalid');
    expect(log.entries().at(-1)?.meta).toEqual({ kind: 'dictionary.menu', ok: false });
  });
});
