import type { OptionsSection } from '../shared/constants';

/**
 * Opens Options (task 5.5). With a section, at that section: an error's
 * button goes straight to the setting that fixes it (`options.html#budget`).
 * An Options tab that is already open is reused, so you don't collect them.
 */

export interface OptionsPageDeps {
  /** `chrome.runtime.getURL('/options.html')` */
  pageUrl: string;
  openOptionsPage: () => Promise<void>;
  /** Nib's own pages open in tabs (`chrome.runtime.getContexts`). */
  tabs: () => Promise<{ documentUrl?: string | undefined; tabId: number; windowId: number }[]>;
  show: (tabId: number, url: string) => Promise<unknown>;
  focusWindow: (windowId: number) => Promise<unknown>;
  create: (url: string) => Promise<unknown>;
}

export function createOptionsOpener(deps: OptionsPageDeps) {
  return async function openOptions(section?: OptionsSection): Promise<void> {
    if (!section) {
      await deps.openOptionsPage();
      return;
    }
    const url = `${deps.pageUrl}#${section}`;
    const open = (await deps.tabs().catch(() => [])).find(
      (tab) => tab.tabId >= 0 && tab.documentUrl?.split('#')[0] === deps.pageUrl,
    );
    if (!open) {
      await deps.create(url);
      return;
    }
    await deps.show(open.tabId, url);
    if (open.windowId >= 0) await deps.focusWindow(open.windowId).catch(() => undefined);
  };
}
