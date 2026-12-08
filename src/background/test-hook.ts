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
}

export function createTestHook(
  commands: Commands,
  queryTabs: () => Promise<CommandTab[]>,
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
  };
}
