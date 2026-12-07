import type { Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { ENABLED, openFixture, openSite, pressCommand, serveFixtures } from './sites';

/**
 * Which fields Nib works in (task 1.2, FLD-01 to FLD-08 and FLD-17), on an
 * enabled site. The hotkey's panel says what Nib read: `field` for a
 * supported field, `scratchpad` (empty) when the focused field is off limits.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** Focus `selector`, press the hotkey, and return what the panel opened on. */
async function scopeAt(page: Page, serviceWorker: Worker, selector: string): Promise<string> {
  await page.locator(selector).click();
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  const panel = page.getByTestId('nib-panel');
  await expect(panel).toBeVisible();
  const scope = (await panel.getAttribute('data-scope')) ?? '';
  if (scope === 'scratchpad') {
    await expect(page.getByPlaceholder('Paste or type text here')).toHaveValue('');
  }
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  return scope;
}

test('FLD-01, FLD-02: a textarea, a text input and a search box are supported; the Badge opens the panel', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  for (const selector of ['#ta', '#subject', '#search']) {
    expect(await scopeAt(page, serviceWorker, selector), selector).toBe('field');
  }

  await page.locator('#ta').click();
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toBeVisible();
  await badge.click();
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'field');
});

test('FLD-05: contenteditable, plaintext-only and role="textbox" editors are supported', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  const page = await openFixture(context, ENABLED, 'contenteditable');
  for (const selector of ['#plain', '#pt', '#role']) {
    expect(await scopeAt(page, serviceWorker, selector), selector).toBe('field');
  }
});

test('FLD-03, FLD-04, FLD-06, FLD-08, PRV-02: on an enabled site, password, email, one-time-code, read-only and opted-out fields are never read', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  for (const selector of ['#password', '#email', '#otp', '#readonly', '#optout']) {
    expect(await scopeAt(page, serviceWorker, selector), selector).toBe('scratchpad');
    await expect(page.getByTestId('nib-badge'), selector).toHaveCount(0);
  }
  expect(await mockCalls()).toEqual([]);
});

test('FLD-07: a tiny field is skipped until it grows to a usable size', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  expect(await scopeAt(page, serviceWorker, '#tiny')).toBe('scratchpad');
  await page.locator('#tiny').evaluate((el: HTMLTextAreaElement) => {
    el.style.width = '300px';
    el.style.height = '60px';
  });
  expect(await scopeAt(page, serviceWorker, '#tiny')).toBe('field');
});

test('FLD-17: spellcheck="false" turns Nib off in an <input>, but not in the main editor', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await page.evaluate(() => {
    for (const id of ['subject', 'ta'])
      document.getElementById(id)?.setAttribute('spellcheck', 'false');
  });
  expect(await scopeAt(page, serviceWorker, '#subject')).toBe('scratchpad');
  expect(await scopeAt(page, serviceWorker, '#ta')).toBe('field');
});
