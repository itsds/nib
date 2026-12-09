import { expect, test } from './fixtures';
import type { BrowserContext } from '@playwright/test';
import {
  ENABLED,
  enableSite,
  fromExtensionPage,
  nibRunning,
  openFixture,
  pressCommand,
  serveFixtures,
} from './sites';

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** The mock engine accepts any key; this one never leaves the browser. */
async function saveKey(context: BrowserContext): Promise<void> {
  await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
}

test('RWR-02: the panel shows "Thinking…", then streams the rewrite from the background', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  await setScenario({ delayMs: 150, rewrite: { chunks: ['I have ', 'an apple.'] } });
  await saveKey(context);
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);

  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-thinking')).toBeVisible();
  await expect(page.getByTestId('nib-output')).toHaveText('I have an apple.');
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-phase', 'done');
  expect(await mockCalls()).toEqual(['rewrite']);
});

test('RWR-03: Cancel stops the request (the mock records the abort) and changes nothing', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  await setScenario({ delayMs: 400, rewrite: { chunks: ['a', 'b', 'c', 'd', 'e'] } });
  await saveKey(context);
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  const before = await page.locator('#ta').inputValue();
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-output')).toContainText('a');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-phase', 'cancelled');
  await expect.poll(mockCalls).toEqual(['rewrite', 'rewrite.abort']);
  expect(await page.locator('#ta').inputValue()).toBe(before);
});

test('NET-01: without a key the panel says to add one and links to the options page', async ({
  context,
  extensionId,
  serviceWorker,
  mockCalls,
}) => {
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-error')).toHaveAttribute('data-code', 'NO_KEY');
  await expect(
    page.getByTestId('nib-error').getByRole('button', { name: 'Add your key' }),
  ).toBeVisible();
  // Once: the Badge's summary above doesn't repeat it.
  await expect(page.getByRole('button', { name: 'Add your key' })).toHaveCount(1);
  expect(await mockCalls()).toEqual([]);
});
