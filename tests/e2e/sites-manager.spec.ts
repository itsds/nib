import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { TEH, checkCalls, storedSettings, typeAndWait, underlinesIn } from './live-helpers';
import {
  ENABLED,
  OTHER,
  nibRunning,
  openFixture,
  openSite,
  preapprove,
  revokeOrigin,
  serveFixtures,
} from './sites';

/**
 * The sites manager on the options page and the popup's controls for the
 * site you're on (docs/PLAN.md task 4.2).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function optionsAt(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#sites`);
  return page;
}

function row(options: Page, origin: string) {
  return options.locator(`[data-testid="site-row"][data-origin="${origin}"]`);
}

async function tabIdOf(serviceWorker: Worker, page: Page): Promise<number> {
  return serviceWorker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)?.id ?? -1,
    page.url(),
  );
}

test('EXT-04: a site whose access is removed in chrome://extensions leaves the list at once', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  const options = await optionsAt(context, extensionId);
  await expect(row(options, ENABLED)).toContainText('site.nib.test');

  await revokeOrigin(context, extensionId, ENABLED);
  await expect(row(options, ENABLED)).toHaveCount(0);
  await expect(options.getByTestId('sites-empty')).toBeVisible();
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(false);
});

test('USR-04: removing a site in Options removes its underlines and Nib from its open tab at once', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await typeAndWait(page, '#note', 'Remember to buy teh milk on the way home', 'issues');
  expect(await underlinesIn(serviceWorker, page, 'note')).toHaveLength(1);

  const options = await optionsAt(context, extensionId);
  await row(options, ENABLED).getByRole('button', { name: 'Remove site.nib.test' }).click();
  await expect(options.getByTestId('sites-result')).toHaveText('Nib is off on site.nib.test.');
  await expect(row(options, ENABLED)).toHaveCount(0);
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(false);
  await expect(page.getByTestId('nib-badge')).toHaveCount(0);
  expect((await storedSettings(serviceWorker)).sites).toEqual({});
  // Nib gave the site's access back (minimal permissions).
  expect(
    await serviceWorker.evaluate(() =>
      chrome.permissions.contains({ origins: ['https://site.nib.test/*'] }),
    ),
  ).toBe(false);
});

test('a site added by its address gets Chrome access and Nib starts in its open tab', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openFixture(context, OTHER, 'textarea');
  expect(await nibRunning(serviceWorker, page)).toBe(false);
  // Chrome's prompt is answered in advance (chrome://extensions → site access).
  await preapprove(context, extensionId, `${OTHER}/*`);
  const options = await optionsAt(context, extensionId);
  const field = options.getByLabel('Add a site');
  await field.fill('not a site');
  await expect(options.getByText('Type a web address, such as notion.so.')).toBeVisible();
  await expect(options.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();

  await field.fill('https://other.nib.test/some/page');
  await options.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(options.getByTestId('sites-result')).toHaveText('Nib now checks on other.nib.test.');
  await expect(row(options, OTHER)).toBeVisible();
  await expect(field).toHaveValue('');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  expect((await storedSettings(serviceWorker)).sites).toEqual({
    [OTHER]: { live: true, formality: 'neutral' },
  });
});

test('USR-06: live checking and formality per site apply to the open tab at once', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await typeAndWait(page, '#note', 'Remember to buy teh milk on the way home', 'issues');

  const options = await optionsAt(context, extensionId);
  const site = row(options, ENABLED);
  await site.getByRole('checkbox', { name: 'Live checking on site.nib.test' }).uncheck();
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);

  await site.getByRole('checkbox', { name: 'Live checking on site.nib.test' }).check();
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(1);

  await site.getByLabel('Formality on site.nib.test').selectOption('formal');
  // The page checks again with the new formality (from Nib's cache or the engine).
  await page.bringToFront();
  await page.locator('#note').click();
  await page.keyboard.type(' today');
  await expect.poll(async () => (await checkCalls(serviceWorker)).at(-1)?.formality).toBe('formal');
  expect((await storedSettings(serviceWorker)).sites).toEqual({
    [ENABLED]: { live: true, formality: 'formal' },
  });
});

test('the popup turns live checking off and sets the formality for the site you are on', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  const popup = await context.newPage();
  await popup.goto(
    `chrome-extension://${extensionId}/popup.html?tabId=${await tabIdOf(serviceWorker, page)}`,
  );
  const controls = popup.getByTestId('nib-popup-site-controls');
  await expect(controls.getByRole('checkbox', { name: 'Check as I type' })).toBeChecked();
  await controls.getByRole('checkbox', { name: 'Check as I type' }).uncheck();
  await controls.getByLabel('Formality').selectOption('casual');
  await expect
    .poll(async () => (await storedSettings(serviceWorker)).sites)
    .toEqual({ [ENABLED]: { live: false, formality: 'casual' } });
});
