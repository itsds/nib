import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, installedOptionsPage, test } from './fixtures';
import {
  ENABLED,
  OTHER,
  enableSite,
  fromExtensionPage,
  grantOrigin,
  nibRunning,
  openFixture,
  serveFixtures,
} from './sites';

/**
 * The toolbar popup (task 1.11). Playwright can't click the toolbar button,
 * so the E2E build opens popup.html as a tab and passes the tab it is about
 * (`?tabId=`), which production builds ignore.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function tabIdOf(serviceWorker: Worker, page: Page): Promise<number> {
  return serviceWorker.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    const id = tabs.find((tab) => tab.url === url)?.id;
    if (id !== undefined) return id;
    // Chrome may leave out the address of Nib's own pages (the practice page).
    const [own] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
    return own?.tabId ?? -1;
  }, page.url());
}

async function openPopup(context: BrowserContext, extensionId: string, tabId: number) {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
  await expect(popup.getByTestId('nib-popup-site')).toBeVisible();
  return popup;
}

async function saveKey(context: BrowserContext): Promise<void> {
  await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
}

test('EXT-07: on a browser page the popup says "Not available on this page" and offers the Scratchpad', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await saveKey(context);
  const page = await context.newPage();
  await page.goto('chrome://version');
  // Nib can't read a chrome:// tab's address: the newest tab is this one.
  const tabId = await serviceWorker.evaluate(async () =>
    Math.max(...(await chrome.tabs.query({})).map((tab) => tab.id ?? -1)),
  );
  const popup = await openPopup(context, extensionId, tabId);
  await expect(popup.getByTestId('nib-popup-site')).toHaveAttribute('data-kind', 'restricted');
  await expect(popup.getByTestId('nib-popup-site')).toContainText('Not available on this page.');
  await expect(popup.getByPlaceholder('Paste or type text here')).toBeVisible();
});

test('USR-04: "Turn on for this site" starts Nib in the open tab; "Turn off" removes it at once', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await saveKey(context);
  // The one-time access Chrome gives when you click Nib's button (activeTab).
  await grantOrigin(context, extensionId, OTHER);
  const page = await openFixture(context, OTHER, 'textarea');
  expect(await nibRunning(serviceWorker, page)).toBe(false);
  const popup = await openPopup(context, extensionId, await tabIdOf(serviceWorker, page));
  const site = popup.getByTestId('nib-popup-site');
  await expect(site).toHaveAttribute('data-kind', 'off');
  await expect(site).toContainText('Nib is off for other.nib.test.');

  await popup.getByRole('button', { name: 'Turn on for this site' }).click();
  await expect(site).toHaveAttribute('data-kind', 'enabled');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);

  await popup.getByRole('button', { name: 'Turn off for this site' }).click();
  await expect(site).toHaveAttribute('data-kind', 'off');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(false);
});

test('pause for an hour or until tomorrow, then resume', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await saveKey(context);
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  const popup = await openPopup(context, extensionId, await tabIdOf(serviceWorker, page));
  const pause = popup.getByTestId('nib-popup-pause');
  await expect(pause).toHaveAttribute('data-state', 'running');

  await popup.getByRole('button', { name: 'Pause for 1 hour' }).click();
  await expect(pause).toHaveAttribute('data-state', 'paused');
  await expect(pause).toContainText('Paused until ');
  await popup.getByRole('button', { name: 'Resume' }).click();
  await expect(pause).toHaveAttribute('data-state', 'running');

  await popup.getByRole('button', { name: 'Pause until tomorrow' }).click();
  await expect(pause).toContainText('Paused until tomorrow.');
});

test("NET-07: today's spend and the warning at 80% of the cap", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await saveKey(context);
  await serviceWorker.evaluate(async () => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await chrome.storage.local.set({
      'nib.usage': { days: { [day]: { usd: 0.85, requests: 3, inTokens: 0, outTokens: 0 } } },
    });
  });
  const page = await openFixture(context, ENABLED, 'textarea');
  const popup = await openPopup(context, extensionId, await tabIdOf(serviceWorker, page));
  const spend = popup.getByTestId('nib-popup-spend');
  await expect(spend).toHaveAttribute('data-state', 'warn');
  await expect(spend.getByTestId('nib-popup-spend-day')).toHaveText(
    'Today: $0.85 of $1.00 — over 80% of your daily cap',
  );
  await expect(spend.getByTestId('nib-popup-spend-month')).toHaveText(
    'This month: $0.85 of $10.00',
  );
});

test('NET-01: without a key the popup asks you to add one; with a key it says nothing', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  // Wait for the tab Chrome opens on install, or it may take over this one.
  await installedOptionsPage(context);
  const page = await openFixture(context, ENABLED, 'textarea');
  const tabId = await tabIdOf(serviceWorker, page);
  const popup = await openPopup(context, extensionId, tabId);
  await expect(popup.getByTestId('nib-popup-key')).toContainText(
    'Add your Claude API key to start rewriting.',
  );
  await expect(popup.getByRole('button', { name: 'Open options' })).toBeVisible();

  await saveKey(context);
  await popup.reload();
  await expect(popup.getByTestId('nib-popup-site')).toBeVisible();
  await expect(popup.getByTestId('nib-popup-key')).toHaveCount(0);
});

test('Scratchpad: paste, rewrite, copy', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  await saveKey(context);
  await setScenario({ rewrite: { chunks: ['I have ', 'an apple.'] } });
  const page = await openFixture(context, ENABLED, 'textarea');
  const popup = await openPopup(context, extensionId, await tabIdOf(serviceWorker, page));
  await popup.getByPlaceholder('Paste or type text here').fill('i has a apple');
  await popup.getByRole('button', { name: 'Polish' }).click();
  await expect(popup.getByTestId('nib-output')).toHaveText('I have an apple.');
  // Copy only: there is no field to replace.
  await expect(popup.getByRole('button', { name: 'Replace', exact: true })).toHaveCount(0);
  await popup.getByRole('button', { name: 'Copy' }).click();
  await expect(popup.getByTestId('nib-status')).toHaveText('Copied.');
  // Paste it into a page to see what was copied.
  await page.bringToFront();
  await page.locator('#ta').fill('');
  await page.locator('#ta').press('Control+v');
  await expect(page.locator('#ta')).toHaveValue('I have an apple.');
  expect(await mockCalls()).toEqual(['rewrite']);
});

test("EXT-10: Options and the popup link to Chrome's shortcuts page to change the hotkey", async ({
  context,
  openOptions,
}) => {
  const options = await openOptions();
  // Task 4.10: each hotkey as Chrome has it now; toggle-site has none until you choose one.
  const rows = options.getByTestId('shortcuts').locator('tbody tr');
  await expect(rows).toHaveText([
    /Open or close the rewrite panel\s*Ctrl\+Shift\+Space/,
    /Jump to the next underline and open its card\s*Alt\+Shift\+J/,
    /Turn checking as you type on or off for the site you are on\s*Not set/,
  ]);
  const opened = context.waitForEvent('page');
  await options.getByRole('button', { name: 'Change the shortcuts' }).click();
  const shortcuts = await opened;
  await expect.poll(() => shortcuts.url()).toBe('chrome://extensions/shortcuts');

  const practice = context.waitForEvent('page');
  await options.getByRole('button', { name: 'Try it on the practice page' }).click();
  await expect((await practice).getByRole('heading', { name: 'Practice with Nib' })).toBeVisible();
});

test('on the practice page the popup says so; its footer opens the practice page', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await saveKey(context);
  const practice = await context.newPage();
  await practice.goto(`chrome-extension://${extensionId}/practice.html`);
  const popup = await openPopup(context, extensionId, await tabIdOf(serviceWorker, practice));
  await expect(popup.getByTestId('nib-popup-site')).toHaveAttribute('data-kind', 'practice');
  await expect(popup.getByTestId('nib-popup-site')).toContainText("This is Nib's practice page.");

  const opened = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'Practice page' }).click();
  const page = await opened;
  await expect(page.getByRole('heading', { name: 'Practice with Nib' })).toBeVisible();
});
