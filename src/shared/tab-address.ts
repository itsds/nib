import { browser } from 'wxt/browser';

/**
 * A tab's address. Chrome leaves `tab.url` out when Nib may not see the page,
 * and it can leave it out for Nib's own pages too (the practice page: CI's
 * Chrome does). `runtime.getContexts` lists Nib's own pages with their tab and
 * address and needs no permission, so it fills that gap. Other sites stay
 * unknown, as Chrome intends.
 */

export interface TabLike {
  id?: number | undefined;
  url?: string | undefined;
}

export interface OwnContext {
  frameId: number;
  documentUrl?: string | undefined;
}

export type GetOwnContexts = (tabId: number) => Promise<OwnContext[]>;

const ownContexts: GetOwnContexts = (tabId) =>
  browser.runtime.getContexts({ contextTypes: ['TAB'], tabIds: [tabId] });

export async function tabAddress(
  tab: TabLike,
  getContexts: GetOwnContexts = ownContexts,
): Promise<string | undefined> {
  if (tab.url) return tab.url;
  if (tab.id === undefined) return undefined;
  try {
    const contexts = await getContexts(tab.id);
    return contexts.find((context) => context.frameId === 0)?.documentUrl;
  } catch {
    return undefined;
  }
}

/** Tabs with their address filled in where Nib may know it. */
export async function withAddresses<T extends TabLike>(
  tabs: readonly T[],
  getContexts: GetOwnContexts = ownContexts,
): Promise<T[]> {
  return Promise.all(
    tabs.map(async (tab) => {
      const url = await tabAddress(tab, getContexts);
      return url === undefined ? tab : { ...tab, url };
    }),
  );
}
