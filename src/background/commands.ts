import type { Logger } from '../shared/log';
import type { BrowserKind } from '../shared/platform';
import type { Push } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import { isOriginEnabled, originOf, pageSupport } from '../shared/sites';
import { CONTENT_SCRIPT_FILE } from './sites';

/**
 * The `open-panel` hotkey and the "Rewrite with Nib" context menu
 * (docs/PLAN.md section 3.4, step 1; D-08).
 *
 * A frame that already runs Nib answers first. On a site you haven't enabled
 * there is no content script yet, so Nib injects it one time through
 * `activeTab`, which Chrome grants for this tab because you pressed the hotkey
 * or clicked the menu (PRV-01: nothing is read before you act). Pages where
 * scripts can't run get the popup instead (EXT-07). Nib's own pages (the
 * practice page) run the content code themselves, so they are only asked.
 *
 * Canvas editors (Google Docs, Figma; Phase 6d) get the clipboard panel: the
 * content script goes into the top frame only, where it reads nothing and
 * opens a box you paste into (CLP-01, CLP-02). If the browser refuses, the
 * popup opens, as before (CLP-13).
 */

export const MENU_ID = 'nib-rewrite';
export const MENU_TITLE = 'Rewrite with Nib';

export type PanelSource = 'command' | 'menu';
export type OpenResult = 'opened' | 'injected' | 'popup' | 'failed';
/** `next-issue`: a frame opened a card, or none had an underline to show. */
export type NextResult = 'shown' | 'none';
/**
 * `toggle-site` (task 4.10): live checking is now on or off for the site, or
 * the popup opened because Nib isn't on this site yet (Chrome asks for a site
 * only from a click in Nib's own pages).
 */
export type ToggleResult = 'on' | 'off' | 'popup' | 'failed';

export interface CommandTab {
  id?: number | undefined;
  url?: string | undefined;
  windowId?: number | undefined;
}

export interface CommandsDeps {
  tabs: {
    sendMessage(tabId: number, message: Push, options?: { frameId?: number }): Promise<unknown>;
    query(info: { active: true; lastFocusedWindow: true }): Promise<CommandTab[]>;
  };
  scripting: {
    executeScript(injection: {
      target: { tabId: number; frameIds: number[] };
      files: string[];
    }): Promise<unknown>;
  };
  /** `chrome.action.openPopup`. Rejects when Chrome won't open it. */
  openPopup(windowId: number | undefined): Promise<void>;
  /** `chrome.runtime.getURL('/')`: Nib's own pages start with it. */
  extensionOrigin?: string;
  /** Your settings, for `toggle-site`. Without them the hotkey only logs. */
  settings?: Pick<SettingsStore, 'get' | 'update'>;
  log: Logger;
  /** Which browser's restricted pages apply (FFX-08). Defaults to the build's. */
  browser?: BrowserKind;
}

export type MenuContext = 'editable' | 'selection';

export interface MenusApi {
  removeAll(): Promise<void>;
  create(properties: {
    id: string;
    title: string;
    contexts: [MenuContext, ...MenuContext[]];
  }): void;
}

/** "Add to Nib's dictionary" for selected text (task 4.3). `%s` is Chrome's placeholder for the selection. */
export const DICTIONARY_MENU_ID = 'nib-dictionary';
export const DICTIONARY_MENU_TITLE = 'Add “%s” to Nib’s dictionary';

function isHandled(reply: unknown): boolean {
  return (
    typeof reply === 'object' && reply !== null && (reply as { handled?: unknown }).handled === true
  );
}

export function createCommands(deps: CommandsDeps) {
  const { tabs, scripting, log, extensionOrigin } = deps;

  function ownPage(url: string | undefined): boolean {
    return Boolean(extensionOrigin && url?.startsWith(extensionOrigin));
  }

  async function ask(
    tabId: number,
    source: PanelSource,
    frameId: number | undefined,
  ): Promise<boolean> {
    const message: Push = {
      type: 'panel.toggle',
      source,
      target: frameId === undefined ? 'focused' : 'this',
    };
    try {
      const reply =
        frameId === undefined
          ? await tabs.sendMessage(tabId, message)
          : await tabs.sendMessage(tabId, message, { frameId });
      return isHandled(reply);
    } catch {
      // No Nib in that frame (or an old copy whose extension context is gone).
      return false;
    }
  }

  async function inject(tabId: number, frameId: number): Promise<boolean> {
    try {
      await scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        files: [CONTENT_SCRIPT_FILE],
      });
      return true;
    } catch {
      // Chrome refused: a restricted page, or no access to this frame.
      return false;
    }
  }

  async function popup(windowId: number | undefined): Promise<OpenResult> {
    try {
      await deps.openPopup(windowId);
      return 'popup';
    } catch {
      return 'failed';
    }
  }

  async function run(
    tab: CommandTab,
    source: PanelSource,
    frameId: number | undefined,
  ): Promise<OpenResult> {
    if (tab.id === undefined) return popup(tab.windowId);
    const tabId = tab.id;
    if (ownPage(tab.url)) {
      return (await ask(tabId, source, frameId)) ? 'opened' : popup(tab.windowId);
    }
    // Nothing is awaited before this, so Firefox before 149 still counts the
    // popup as opened from your hotkey (FFX-06).
    const support = tab.url === undefined ? 'ok' : pageSupport(tab.url, deps.browser);
    if (support === 'restricted') return popup(tab.windowId);
    if (support === 'canvas') return clipboard(tabId, source, tab.windowId);

    // The hotkey goes to the focused frame; the menu names its frame.
    if (frameId === undefined && (await ask(tabId, source, undefined))) return 'opened';
    const frames = frameId !== undefined && frameId !== 0 ? [frameId, 0] : [0];
    for (const frame of frames) {
      if (await ask(tabId, source, frame)) return 'opened';
      if ((await inject(tabId, frame)) && (await ask(tabId, source, frame))) return 'injected';
    }
    return popup(tab.windowId);
  }

  /**
   * A canvas editor (CLP-01): the clipboard panel lives in the top frame, the
   * only frame where Nib runs on such a page. Its frames, like Google Docs'
   * hidden text box, run nothing, so the menu's frame doesn't matter.
   */
  async function clipboard(
    tabId: number,
    source: PanelSource,
    windowId: number | undefined,
  ): Promise<OpenResult> {
    if (await ask(tabId, source, 0)) return 'opened';
    if ((await inject(tabId, 0)) && (await ask(tabId, source, 0))) return 'injected';
    return popup(windowId);
  }

  /** Open or close the panel in `tab`. `frameId` comes from the context menu. */
  async function openPanel(
    tab: CommandTab,
    source: PanelSource,
    frameId?: number,
  ): Promise<OpenResult> {
    const result = await run(tab, source, frameId);
    log.info('command', { kind: `${source}.${result}` });
    return result;
  }

  /**
   * The `next-issue` hotkey (OVL-15): the innermost focused frame opens a
   * focused card on the next underline. Only frames already running Nib can
   * have underlines, so nothing is injected.
   */
  async function nextIssue(tab: CommandTab): Promise<NextResult> {
    let result: NextResult = 'none';
    if (tab.id !== undefined) {
      try {
        if (isHandled(await tabs.sendMessage(tab.id, { type: 'issue.next' }))) result = 'shown';
      } catch {
        // No Nib in this tab.
      }
    }
    log.info('command', { kind: `next-issue.${result}` });
    return result;
  }

  /**
   * The `toggle-site` hotkey (task 4.10, no key until you choose one): turn
   * live checking on or off for the site you're on. Open tabs hear of it
   * through `config.changed` (USR-04: off removes the underlines at once and
   * cancels checks), and the page shows a toast. On a site Nib isn't on yet,
   * the popup opens with "Enable on this site".
   */
  async function toggleSite(tab: CommandTab): Promise<ToggleResult> {
    const { settings } = deps;
    const origin = pageSupport(tab.url, deps.browser) === 'ok' ? originOf(tab.url) : null;
    let result: ToggleResult = 'failed';
    if (settings && origin && isOriginEnabled(await settings.get(), origin)) {
      const after = await settings.update((current) => {
        const site = current.sites[origin];
        if (!site) return current;
        return { ...current, sites: { ...current.sites, [origin]: { ...site, live: !site.live } } };
      });
      const site = after.sites[origin];
      if (site) result = site.live ? 'on' : 'off';
    }
    if (result !== 'failed') {
      if (tab.id !== undefined) {
        const message: Push = { type: 'live.toggled', on: result === 'on' };
        await tabs.sendMessage(tab.id, message, { frameId: 0 }).catch(() => undefined);
      }
    } else if (settings) {
      result = (await popup(tab.windowId)) === 'popup' ? 'popup' : 'failed';
    }
    log.info('command', { kind: `toggle-site.${result}` });
    return result;
  }

  /** `chrome.commands.onCommand`. */
  async function onCommand(
    name: string,
    tab?: CommandTab,
  ): Promise<OpenResult | NextResult | ToggleResult | null> {
    if (name !== 'open-panel' && name !== 'next-issue' && name !== 'toggle-site') {
      log.info('command', { kind: name });
      return null;
    }
    const target = tab ?? (await tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (name === 'next-issue') return nextIssue(target ?? {});
    if (name === 'toggle-site') return toggleSite(target ?? {});
    return openPanel(target ?? {}, 'command');
  }

  return { openPanel, onCommand, nextIssue, toggleSite };
}

export type Commands = ReturnType<typeof createCommands>;

/** The context menu items, created on install and update. */
export async function createMenus(menus: MenusApi): Promise<void> {
  await menus.removeAll();
  menus.create({ id: MENU_ID, title: MENU_TITLE, contexts: ['editable', 'selection'] });
  menus.create({ id: DICTIONARY_MENU_ID, title: DICTIONARY_MENU_TITLE, contexts: ['selection'] });
}
