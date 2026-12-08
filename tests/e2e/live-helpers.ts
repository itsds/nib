import type { Page, Worker } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import type { MockCall, MockScenarioInput } from '../../src/engine/mock';
import { expect } from './fixtures';
import { topHook } from './sites';

/**
 * Helpers for the Phase 4 specs: settings changed in Options or the popup
 * act on a page that is already open (USR-03, USR-04, USR-06).
 */

export type MockIssue = NonNullable<NonNullable<MockScenarioInput['check']>['issues']>[number];

export const TEH: MockIssue = {
  original: 'teh',
  replacements: ['the'],
  context_before: '',
  context_after: '',
  category: 'spelling',
  explanation: 'Looks like a typo.',
  confidence: 'high',
};

export const SOME_WORDY: MockIssue = {
  original: 'in order to',
  replacements: ['to'],
  context_before: '',
  context_after: '',
  category: 'clarity',
  explanation: 'Shorter.',
  confidence: 'high',
};

/** Drawn underlines in one field of the chat fixture (`note`, `composer`, `rich`). */
export async function underlinesIn(
  serviceWorker: Worker,
  page: Page,
  field: string,
): Promise<UnderlineInfo[]> {
  const { drawn } = await topHook<{ drawn: UnderlineInfo[] }>(serviceWorker, page, 'underlines');
  return drawn.filter((d) => d.field === field);
}

/** Click into `selector`, type `text` and wait for the Badge to show `state`. */
export async function typeAndWait(
  page: Page,
  selector: string,
  text: string,
  state: 'issues' | 'ok',
): Promise<void> {
  await page.locator(selector).click();
  await page.keyboard.type(text);
  await expect(page.getByTestId('nib-badge')).toHaveAttribute('data-state', state);
}

/** Every check the mock engine got, with its switches and counts (never text). */
export async function checkCalls(serviceWorker: Worker): Promise<MockCall[]> {
  return serviceWorker.evaluate(async () => {
    const stored = (await chrome.storage.local.get('nib.mock.checks'))['nib.mock.checks'];
    return Array.isArray(stored)
      ? (stored as MockCall[]).filter((call) => call.method === 'check')
      : [];
  });
}

/** The settings as stored. */
export async function storedSettings(serviceWorker: Worker): Promise<Record<string, unknown>> {
  return serviceWorker.evaluate(
    async () =>
      (await chrome.storage.local.get('nib.settings'))['nib.settings'] as Record<string, unknown>,
  );
}
