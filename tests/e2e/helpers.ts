import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect } from './fixtures';

export { installedOptionsPage } from './fixtures';

export async function badge(serviceWorker: Worker): Promise<{ text: string; title: string }> {
  return serviceWorker.evaluate(async () => ({
    text: await chrome.action.getBadgeText({}),
    title: await chrome.action.getTitle({}),
  }));
}

export async function keyState(page: Page): Promise<string | null> {
  return page.getByTestId('key-state').getAttribute('data-state');
}

export async function typeKey(page: Page, key: string): Promise<void> {
  await page.getByLabel('API key', { exact: true }).fill(key);
}

export async function clickTest(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Test', exact: true })).toBeEnabled();
}

/** Every chrome.storage.local entry, as JSON strings by key. */
export async function storedEntries(serviceWorker: Worker): Promise<Record<string, string>> {
  return serviceWorker.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, JSON.stringify(v)]));
  });
}

/**
 * Stop Nib's service worker, as Chrome does after about 30 idle seconds.
 * DevTools' own command doesn't reach extension workers, so this uses the
 * Stop button on chrome://serviceworker-internals.
 */
export async function stopServiceWorker(
  context: BrowserContext,
  extensionId: string,
): Promise<void> {
  const internals = await context.newPage();
  await internals.goto('chrome://serviceworker-internals/');
  const registration = internals.locator('.serviceworker-registration', {
    hasText: `chrome-extension://${extensionId}/`,
  });
  await expect(registration).toContainText('Running Status: RUNNING');
  await registration.getByRole('button', { name: 'Stop' }).click();
  await expect(registration).toContainText('Running Status: STOPPED');
  await internals.close();
}
