import { expect, test } from './fixtures';
import {
  ENABLED,
  OTHER,
  clickMenu,
  enableSite,
  fromExtensionPage,
  grantOrigin,
  nibRunning,
  openFixture,
  pressCommand,
  serveFixtures,
} from './sites';

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

test('USR-07: the hotkey opens the panel for the focused field, and pressing it again closes it', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await page.locator('#ta').click();

  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  const panel = page.getByTestId('nib-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-scope', 'field');
  await expect(page.getByTestId('nib-panel')).toHaveCount(1);

  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(panel).toHaveCount(0);
  // Focus goes back to the field.
  await expect(page.locator('#ta')).toBeFocused();
});

test('PRV-01: a site that is not enabled runs nothing until you press the hotkey; then Nib is injected once', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  // Stands in for the one-time activeTab grant (see grantOrigin).
  await grantOrigin(context, extensionId, OTHER);
  const page = await openFixture(context, OTHER, 'textarea');
  await page.locator('#ta').click();
  expect(await nibRunning(serviceWorker, page)).toBe(false);
  await expect(page.locator('nib-root')).toHaveCount(0);

  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'field');
  // The second press reaches the copy that is now running: no second injection.
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(page.getByTestId('nib-panel')).toHaveCount(0);
  // The site stays off: no Badge appears on focus.
  await page.locator('#subject').click();
  await expect(page.getByTestId('nib-badge')).toHaveCount(0);
});

test('PRV-01: on a site that is not enabled, the hotkey → rewrite → Replace → Ctrl+Z works through activeTab', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await setScenario({ rewrite: { chunks: ['I have ', 'an apple.'] } });
  await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
  await grantOrigin(context, extensionId, OTHER);
  const page = await openFixture(context, OTHER, 'textarea');
  const field = page.locator('#ta');
  const original = await field.inputValue();
  await field.click();
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-output')).toHaveText('I have an apple.');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(field).toHaveValue('I have an apple.');
  await expect(field).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(original);
});

test('RWR-14: the hotkey with no field and no selection opens the Scratchpad', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await page.locator('#away').focus();
  await pressCommand(serviceWorker, page);
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'scratchpad');
});

test('RWR-01: the context menu on a selection outside any field opens a Copy-only panel', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await grantOrigin(context, extensionId, OTHER);
  const page = await openFixture(context, OTHER, 'textarea');
  await page.locator('#outside').selectText();
  expect(await clickMenu(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await expect(panel).toHaveAttribute('data-scope', 'page');
});

test('Esc closes the panel and puts the caret back in the field', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await page.locator('#ta').click();
  await page.locator('#ta').evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  await pressCommand(serviceWorker, page);
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'selection');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('nib-panel')).toHaveCount(0);
  await expect(page.locator('#ta')).toBeFocused();
  expect(
    await page
      .locator('#ta')
      .evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
  ).toEqual([2, 5]);
});
