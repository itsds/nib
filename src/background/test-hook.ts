import type { Commands, CommandTab, NextResult, OpenResult, ToggleResult } from './commands';
import type { DictionaryMenuResult, createDictionaryMenu } from './dictionary-menu';

/**
 * E2E builds only (`wxt build --mode e2e`). Playwright's key presses don't
 * reach Chrome's extension commands, and it can't click context menus, so the
 * tests call these from the service worker instead. The background installs
 * this only when `import.meta.env.MODE === 'e2e'`, which production builds
 * remove (scripts/verify-build.mjs checks that `nibTest` is absent).
 */

export interface NibTestHook {
  /** Run a command on the first tab whose URL starts with `urlPrefix`. */
  command(name: string, urlPrefix: string): Promise<OpenResult | NextResult | ToggleResult | null>;
  /** Click "Rewrite with Nib" in `frameId` (0 = top frame) of that tab. */
  menu(urlPrefix: string, frameId?: number): Promise<OpenResult>;
  /** Click "Add to Nib's dictionary" with `selection` selected in that tab (task 4.3). */
  dictionaryMenu(
    urlPrefix: string,
    selection: string,
    frameId?: number,
  ): Promise<DictionaryMenuResult>;
  /**
   * Call `op` on the content script's E2E hook (src/content/test-hook.ts) in
   * every frame of that tab that runs Nib. One entry per frame that answered.
   */
  content(urlPrefix: string, op: string, ...args: unknown[]): Promise<FrameResult[]>;
}

/** One frame's answer: a value, or the error the hook threw there. */
export interface FrameResult {
  frameId: number;
  result?: unknown;
  error?: string;
}

/** The part of chrome.scripting the hook uses. */
export interface HookScripting {
  executeScript(injection: {
    target: { tabId: number; allFrames: boolean };
    func: (op: string, args: unknown[]) => unknown;
    args: [string, unknown[]];
  }): Promise<{ frameId: number; result?: unknown }[]>;
}

export function createTestHook(
  commands: Commands,
  queryTabs: () => Promise<CommandTab[]>,
  scripting: HookScripting,
  dictionaryMenu?: ReturnType<typeof createDictionaryMenu>,
): NibTestHook {
  async function find(urlPrefix: string): Promise<CommandTab> {
    const tabs = await queryTabs();
    const tab = tabs.find((t) => t.url?.startsWith(urlPrefix));
    if (!tab) {
      const hidden = tabs.filter((t) => !t.url).length;
      throw new Error(
        `nibTest: no tab with that URL (${tabs.length} tabs, ${hidden} without an address)`,
      );
    }
    return tab;
  }
  return {
    command: async (name, urlPrefix) => commands.onCommand(name, await find(urlPrefix)),
    menu: async (urlPrefix, frameId = 0) =>
      commands.openPanel(await find(urlPrefix), 'menu', frameId),
    async dictionaryMenu(urlPrefix, selection, frameId = 0) {
      if (!dictionaryMenu) throw new Error('nibTest: no dictionary menu');
      return dictionaryMenu.onClick(selection, await find(urlPrefix), frameId);
    },
    async content(urlPrefix, op, ...args) {
      const tab = await find(urlPrefix);
      if (tab.id === undefined) throw new Error('nibTest: the tab has no id');
      const results = await scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        // Runs in Nib's isolated world in each frame, next to the content script.
        func: async (name, values) => {
          const hook = (
            globalThis as { nibTestContent?: Record<string, (...a: unknown[]) => unknown> }
          ).nibTestContent;
          const fn = hook?.[name];
          if (!fn) return null;
          try {
            return { value: await fn(...values) };
          } catch (error) {
            return { error: String(error) };
          }
        },
        args: [op, args],
      });
      return results.flatMap((r) => {
        const answer = r.result as { value?: unknown; error?: string } | null | undefined;
        if (!answer) return [];
        return [
          answer.error === undefined
            ? { frameId: r.frameId, result: answer.value }
            : { frameId: r.frameId, error: answer.error },
        ];
      });
    },
  };
}
