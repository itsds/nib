import { expect, test } from './fixtures';
import { TEH, storedSettings, typeAndWait, underlinesIn } from './live-helpers';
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

test('USR-04: the toggle-site hotkey turns checking as you type off and on for the site you are on', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await setScenario({ check: { issues: [TEH] } });
  await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, 'chat');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await typeAndWait(page, '#note', 'I saw teh cat', 'issues');
  expect(await underlinesIn(serviceWorker, page, 'note')).toHaveLength(1);

  // Off: the underlines go at once, and the page says so.
  expect(await pressCommand(serviceWorker, page, 'toggle-site')).toBe('off');
  await expect(page.getByTestId('nib-toast')).toHaveText(
    'Nib stopped checking as you type on this site. Rewrites still work.',
  );
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);
  expect(await storedSettings(serviceWorker)).toMatchObject({
    sites: { [ENABLED]: { live: false } },
  });

  // On again: the text is checked again.
  expect(await pressCommand(serviceWorker, page, 'toggle-site')).toBe('on');
  await expect(page.getByTestId('nib-toast')).toHaveText('Nib checks as you type on this site.');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(1);

  // PRV-01: on a site Nib isn't on, the hotkey offers the popup and reads nothing.
  // grantOrigin stands in for the activeTab grant the key press gives.
  await grantOrigin(context, extensionId, OTHER);
  const other = await openFixture(context, OTHER, 'textarea');
  expect(['popup', 'failed']).toContain(await pressCommand(serviceWorker, other, 'toggle-site'));
  expect(await nibRunning(serviceWorker, other)).toBe(false);
  expect(Object.keys((await storedSettings(serviceWorker)).sites as object)).toEqual([ENABLED]);
});

test("EXT-13: Chrome gives Nib every default hotkey (none is one of Chrome's own)", async ({
  serviceWorker,
}) => {
  type Keys = Record<string, string>;
  const { suggested, assigned } = await serviceWorker.evaluate(async () => {
    const manifest = chrome.runtime.getManifest() as {
      commands?: Record<string, { suggested_key?: { default?: string } }>;
    };
    const commands = (await chrome.commands.getAll()) as { name?: string; shortcut?: string }[];
    const suggested: Keys = {};
    for (const [name, command] of Object.entries(manifest.commands ?? {})) {
      if (command.suggested_key?.default) suggested[name] = command.suggested_key.default;
    }
    const assigned: Keys = {};
    for (const command of commands)
      if (command.name) assigned[command.name] = command.shortcut ?? '';
    return { suggested, assigned };
  });
  expect(Object.keys(suggested).sort()).toEqual(['next-issue', 'open-panel']);
  for (const [name, key] of Object.entries(suggested)) expect(assigned[name]).toBe(key);
  expect(assigned['toggle-site']).toBe('');
});
