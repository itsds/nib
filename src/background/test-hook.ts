import type { Commands, CommandTab, OpenResult } from './commands';

/**
 * E2E builds only (`wxt build --mode e2e`). Playwright's key presses don't
 * reach Chrome's extension commands, and it can't click context menus, so the
 * tests call these from the service worker instead. The background installs
 * this only when `import.meta.env.MODE === 'e2e'`, which production builds
 * remove (scripts/verify-build.mjs checks that `nibTest` is absent).
 */

export interface NibTestHook {
  /** Run a command on the first tab whose URL starts with `urlPrefix`. */
  command(name: string, urlPrefix: string): Promise<OpenResult | null>;
  /** Click "Rewrite with Nib" in `frameId` (0 = top frame) of that tab. */
  menu(urlPrefix: string, frameId?: number): Promise<OpenResult>;
  /**
   * Call `op` on the content script's E2E hook (src/content/test-hook.ts) in
   * every frame of that tab that runs Nib. One entry per frame that answered.
   */
  content(urlPrefix: string, op: string, ...args: unknown[]): Promise<FrameResult[]>;
}

export interface FrameResult {
  frameId: number;
  result: unknown;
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
          return fn ? { value: await fn(...values) } : null;
        },
        args: [op, args],
      });
      return results
        .filter((r) => r.result !== null && r.result !== undefined)
        .map((r) => ({ frameId: r.frameId, result: (r.result as { value: unknown }).value }));
    },
  };
}
