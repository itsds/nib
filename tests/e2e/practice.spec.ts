import type { BrowserContext, Locator, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { fromExtensionPage, pressCommand } from './sites';

/**
 * Nib's practice page (task 1.12): an extension page with a text input, a
 * textarea and a rich text box full of mistakes. It runs the content code
 * itself, so it works without enabling any site.
 */

async function openPractice(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/practice.html`);
  await expect(page.getByRole('heading', { name: 'Practice with Nib' })).toBeVisible();
  return page;
}

async function saveKey(context: BrowserContext): Promise<void> {
  await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
}

async function rewriteAndReplace(page: Page, serviceWorker: Worker, field: Locator) {
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'field');
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-phase', 'done');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(field).toBeFocused();
}

test('the practice page has a text input, a textarea and a rich text box with mistakes', async ({
  context,
  extensionId,
}) => {
  const page = await openPractice(context, extensionId);
  await expect(page.locator('#practice-subject')).toHaveValue(/abuot/);
  await expect(page.locator('#practice-email')).toHaveValue(/i has a apple/);
  await expect(page.locator('#practice-notes')).toContainText('defintely');
  await expect(page.locator('#practice-notes strong')).toHaveCount(1);
  // The hotkey Chrome actually has for Nib.
  await expect(page.locator('#practice-hotkey')).toHaveText('Ctrl+Shift+Space');
});

test('textarea: hotkey → rewrite → Replace → Ctrl+Z restores; "Start over" brings the samples back', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await saveKey(context);
  const rewrite = 'Hi Sam,\n\nI have an apple.';
  await setScenario({ rewrite: { chunks: [rewrite] } });
  const page = await openPractice(context, extensionId);
  const field = page.locator('#practice-email');
  const original = await field.inputValue();
  await field.click();
  await rewriteAndReplace(page, serviceWorker, field);
  await expect(field).toHaveValue(rewrite);
  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(original);

  await field.press('Control+End');
  await page.keyboard.type(' I typed this.');
  await expect(field).not.toHaveValue(original);
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.locator('#practice-email')).toHaveValue(original);
});

test('input: hotkey → rewrite → Replace → Ctrl+Z restores', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await saveKey(context);
  await setScenario({ rewrite: { chunks: ['A quick question about tomorrow’s meeting'] } });
  const page = await openPractice(context, extensionId);
  const subject = page.locator('#practice-subject');
  await subject.click();
  await rewriteAndReplace(page, serviceWorker, subject);
  await expect(subject).toHaveValue('A quick question about tomorrow’s meeting');
  await page.keyboard.press('Control+z');
  await expect(subject).toHaveValue('quick question abuot tomorows meeting');
});

test('rich text: hotkey → rewrite → Replace → Ctrl+Z restores', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await saveKey(context);
  const rewrite = 'We definitely need to finalise the budget before Friday.';
  await setScenario({ rewrite: { chunks: [rewrite] } });
  const page = await openPractice(context, extensionId);
  const notes = page.locator('#practice-notes');
  const before = await notes.innerText();
  await notes.locator('p').first().click();
  await rewriteAndReplace(page, serviceWorker, notes);
  await expect(notes).toHaveText(rewrite);
  await page.keyboard.press('Control+z');
  await expect.poll(() => notes.innerText()).toBe(before);
});

test('FLD-03: in the password box the hotkey opens an empty Scratchpad and reads nothing', async ({
  context,
  extensionId,
  serviceWorker,
  mockCalls,
}) => {
  const page = await openPractice(context, extensionId);
  await page.locator('#practice-password').click();
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'scratchpad');
  await expect(page.getByPlaceholder('Paste or type text here')).toHaveValue('');
  expect(await mockCalls()).toEqual([]);
});
