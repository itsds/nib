import { addWords, normalizeWord } from '../shared/dictionary';
import type { Logger } from '../shared/log';
import type { Push } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';

/**
 * The context menu's "Add to Nib's dictionary" (docs/PLAN.md task 4.3). You
 * right-click a selection and choose it, so Chrome hands Nib the selected
 * text: on any site, because you acted (PRV-01). The word goes into your
 * settings; open pages hear of it through `config.changed` and its
 * underlines go at once (USR-03). The frame you clicked in gets a toast if
 * Nib runs there. The word is never logged.
 */

export type DictionaryMenuResult = 'added' | 'exists' | 'full' | 'invalid';

export interface DictionaryMenuDeps {
  settings: Pick<SettingsStore, 'update'>;
  tabs: {
    sendMessage(tabId: number, message: Push, options?: { frameId?: number }): Promise<unknown>;
  };
  log: Logger;
}

export function createDictionaryMenu(deps: DictionaryMenuDeps) {
  const { settings, tabs, log } = deps;

  async function add(selection: string | undefined): Promise<DictionaryMenuResult> {
    const word = normalizeWord(selection ?? '');
    if (word === null) return 'invalid';
    let result: DictionaryMenuResult = 'added';
    await settings.update((current) => {
      const out = addWords(current.dictionary, [word]);
      result = out.added ? 'added' : out.full ? 'full' : 'exists';
      return out.added ? { ...current, dictionary: out.dictionary } : current;
    });
    return result;
  }

  return {
    async onClick(
      selection: string | undefined,
      tab: { id?: number | undefined } | undefined,
      frameId?: number,
    ): Promise<DictionaryMenuResult> {
      let result: DictionaryMenuResult;
      try {
        result = await add(selection);
      } catch {
        log.warn('diag', { kind: 'dictionary.menu', ok: false });
        return 'invalid';
      }
      log.info('command', { kind: `menu.dictionary.${result}` });
      if (tab?.id !== undefined) {
        await tabs
          .sendMessage(
            tab.id,
            { type: 'dictionary.result', result },
            frameId === undefined ? undefined : { frameId },
          )
          .catch(() => undefined);
      }
      return result;
    },
  };
}
