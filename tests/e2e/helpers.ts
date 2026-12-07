import type { Page, Worker } from '@playwright/test';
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
