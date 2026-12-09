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
  options: { restarts?: boolean } = {},
): Promise<void> {
  const internals = await context.newPage();
  await internals.goto('chrome://serviceworker-internals/');
  const registration = internals.locator('.serviceworker-registration', {
    hasText: `chrome-extension://${extensionId}/`,
  });
  await expect(registration).toContainText('Running Status: RUNNING');
  await registration.getByRole('button', { name: 'Stop' }).click();
  // With a tab still talking to it, Chrome starts the worker again at once,
  // too soon to see it stopped (`restarts`): the caller checks what follows.
  if (!options.restarts) await expect(registration).toContainText('Running Status: STOPPED');
  await internals.close();
}

/**
 * The options tab a button opened, or brought forward, at `section`: its
 * heading has focus (task 5.5). A tab already open is reused, so look in
 * every tab rather than wait for a new one.
 */
export async function optionsAt(context: BrowserContext, section: string): Promise<Page> {
  const heading = `${section}-heading`;
  let found: Page | undefined;
  await expect
    .poll(
      async () => {
        for (const page of context.pages()) {
          if (!/\/options\.html/.test(page.url())) continue;
          const focused = await page
            .evaluate((id) => document.activeElement?.id === id, heading)
            .catch(() => false);
          if (focused) {
            found = page;
            return true;
          }
        }
        return false;
      },
      { message: `Options open at ${section}, its heading focused` },
    )
    .toBe(true);
  return found as Page;
}
