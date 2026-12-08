import type { BrowserContext, Worker } from '@playwright/test';
import { expect, installedOptionsPage, test } from './fixtures';
import { clickTest, typeKey } from './helpers';

/**
 * First-run setup (docs/PLAN.md task 4.1): key → test → choose sites →
 * budget → the practice page. Chrome opens it on install as
 * `options.html#welcome`.
 */

const VALID_KEY = 'sk-ant-api03-e2e-valid-key-000000';

/** Allow a site in chrome://extensions first, so Chrome's prompt doesn't block the test. */
async function preapprove(context: BrowserContext, extensionId: string, pattern: string) {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(([id, p]) => chrome.developerPrivate.addHostPermission(id, p), [
    extensionId,
    pattern,
  ] as const);
  await page.close();
}

async function storedSettings(serviceWorker: Worker): Promise<Record<string, unknown>> {
  return serviceWorker.evaluate(
    async () =>
      (await chrome.storage.local.get('nib.settings'))['nib.settings'] as Record<string, unknown>,
  );
}

test('NET-01: first run opens setup: key → test → sites → budget → the practice page', async ({
  context,
  extensionId,
  serviceWorker,
  mockCalls,
}) => {
  const page = await installedOptionsPage(context);
  expect(page.url()).toMatch(/\/options\.html#welcome$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nib');
  const step = page.getByTestId('welcome-step');
  await expect(step).toHaveAttribute('data-step', 'key');

  // 1. Key, then Test.
  await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'missing');
  await typeKey(page, VALID_KEY);
  await clickTest(page);
  await expect(page.getByTestId('key-result')).toHaveText('✓ Your key works and is saved.');
  await page.getByRole('button', { name: 'Next' }).click();

  // 2. Sites: Gmail is ticked; Chrome grants access (allowed beforehand here).
  await expect(step).toHaveAttribute('data-step', 'sites');
  await preapprove(context, extensionId, 'https://mail.google.com/*');
  await page.getByRole('checkbox', { name: /Gmail/ }).check();
  await page.getByRole('button', { name: 'Next' }).click();

  // 3. Budget.
  await expect(step).toHaveAttribute('data-step', 'budget');
  await page.getByLabel('Daily cap ($)').fill('2');
  await page.getByLabel('Monthly cap ($)').fill('20');
  await page.getByRole('button', { name: 'Next' }).click();

  // 4. Done: the practice page.
  await expect(step).toHaveAttribute('data-step', 'done');
  await expect.poll(async () => (await storedSettings(serviceWorker)).onboarded).toBe(true);
  const settings = await storedSettings(serviceWorker);
  expect(settings.sites).toEqual({
    'https://mail.google.com': { live: true, formality: 'neutral' },
  });
  expect(settings.budget).toEqual({ dailyUsd: 2, monthlyUsd: 20, hardStop: true });
  const registered = await serviceWorker.evaluate(async () =>
    (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id),
  );
  expect(registered).toEqual(['nib-site:https://mail.google.com']);

  const opened = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Open the practice page' }).click();
  await expect((await opened).getByRole('heading', { name: 'Practice with Nib' })).toBeVisible();
  expect(await mockCalls()).toEqual(['testKey']);
});

test('setup can be skipped; the options page then shows every setting and no banner', async ({
  context,
  serviceWorker,
}) => {
  const page = await installedOptionsPage(context);
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page.getByTestId('welcome')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Anthropic API key' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
  await expect(page.getByTestId('setup-banner')).toHaveCount(0);
  expect((await storedSettings(serviceWorker)).onboarded).toBe(true);
});

test('before setup is done the options page offers it; Back and the sites step keep what you had', async ({
  openOptions,
}) => {
  const page = await openOptions();
  const banner = page.getByTestId('setup-banner');
  await expect(banner).toContainText("Nib isn't set up yet.");
  await banner.getByRole('button', { name: 'Start setup' }).click();
  const step = page.getByTestId('welcome-step');
  await expect(step).toHaveAttribute('data-step', 'key');
  // No key yet: the step can still be passed, and you can go back.
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(step).toHaveAttribute('data-step', 'sites');
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(step).toHaveAttribute('data-step', 'key');
  await page.getByRole('button', { name: 'Next' }).click();
  // Nothing ticked: no prompt, straight on.
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(step).toHaveAttribute('data-step', 'budget');
  await page.getByLabel('Daily cap ($)').fill('abc');
  await expect(page.getByText('Enter an amount in dollars, such as 1 or 2.50.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.getByLabel('Daily cap ($)').fill('1.50');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(step).toHaveAttribute('data-step', 'done');
  await page.getByRole('button', { name: 'See all settings' }).click();
  await expect(page.getByTestId('setup-banner')).toHaveCount(0);
  expect(page.url()).toMatch(/\/options\.html$/);
});
