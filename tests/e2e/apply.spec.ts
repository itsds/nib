import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { ENABLED, openSite, polish, pressCommand, serveFixtures } from './sites';

/**
 * The Applier on real editors (task 1.8): a rewrite streams from the mock
 * engine, Replace puts it in through the editor's own editing path, and
 * Ctrl+Z gives the original back.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function replace(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
}

/** The editor's text as you see it, with blank lines between blocks collapsed. */
async function textOf(page: Page, selector: string): Promise<string> {
  const text = await page.locator(selector).innerText();
  return text.replace(/\n{2,}/g, '\n').trim();
}

test('APL-02, APL-09: textarea — Replace types the rewrite in, keeps focus, fires input; Ctrl+Z restores', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite = 'I have an apple. They are going to the park at 5 pm on May 3.';
  const page = await openSite(args, 'textarea', [rewrite]);
  const field = page.locator('#ta');
  const original = await field.inputValue();
  await field.click();
  await polish(page, args.serviceWorker);
  const inputsBefore = Number(await page.locator('#inputs').textContent());

  await replace(page);
  await expect(field).toHaveValue(rewrite);
  await expect(field).toBeFocused();
  // The caret sits right after the rewrite.
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(rewrite.length);
  // The site's own listeners saw a native input event (draft save, send button).
  expect(Number(await page.locator('#inputs').textContent())).toBeGreaterThan(inputsBefore);

  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(original);
});

test('APL-02: React textarea — the rewrite reaches React state; Ctrl+Z restores', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite = 'I have an apple. They are going to the park.';
  const page = await openSite(args, 'react-textarea', [rewrite]);
  const field = page.locator('#ta');
  const original = await field.inputValue();
  await field.click();
  await polish(page, args.serviceWorker);

  await replace(page);
  await expect(field).toHaveValue(rewrite);
  await expect(page.locator('#state')).toHaveText(rewrite);

  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(original);
  await expect(page.locator('#state')).toHaveText(original);
});

test('APL-02: a React field that ignores scripted typing gets the native value setter; Back to original restores it', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite = 'We were late for the meeting.';
  const page = await openSite(args, 'react-textarea', [rewrite]);
  const field = page.locator('#ta-strict');
  const original = await field.inputValue();
  await field.click();
  await polish(page, args.serviceWorker);

  await replace(page);
  await expect(field).toHaveValue(rewrite);
  await expect(page.locator('#state-strict')).toHaveText(rewrite);

  await page.getByRole('button', { name: 'Back to original' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Back to the original.');
  await expect(field).toHaveValue(original);
  await expect(page.locator('#state-strict')).toHaveText(original);
});

test('APL-03: contenteditable — Replace changes the whole field; Ctrl+Z restores', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite = 'I have an apple. They are going to the park.';
  const page = await openSite(args, 'contenteditable', [rewrite]);
  const original = await textOf(page, '#plain');
  await page.locator('#plain').click();
  await polish(page, args.serviceWorker);

  await replace(page);
  expect(await textOf(page, '#plain')).toBe(rewrite);
  await expect(page.locator('#plain')).toBeFocused();

  await page.keyboard.press('Control+z');
  await expect.poll(() => textOf(page, '#plain')).toBe(original);
});

/**
 * APL-14: Replace with the keyboard and Ctrl+Z straight after, while Nib is
 * still reading its edit back. The undo is yours: Nib doesn't put the
 * rewrite back over it.
 */
async function replaceThenUndo(page: Page, landed: () => Promise<boolean>): Promise<void> {
  await page.getByRole('button', { name: 'Replace', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(landed, { intervals: [5] }).toBe(true);
  await page.keyboard.press('Control+z');
}

test('APL-14: textarea — Ctrl+Z straight after Replace stays undone', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite = 'I have an apple. They are going to the park at 5 pm on May 3.';
  const page = await openSite(args, 'textarea', [rewrite]);
  const field = page.locator('#ta');
  const original = await field.inputValue();
  await field.click();
  await polish(page, args.serviceWorker);

  await replaceThenUndo(page, async () => (await field.inputValue()) === rewrite);
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(field).toHaveValue(original);
  // Still undone a while later: nothing was tried again.
  await page.waitForTimeout(300);
  await expect(field).toHaveValue(original);
});

test('APL-14: contenteditable — Ctrl+Z straight after Replace stays undone, with no clipboard fallback', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite = 'I have an apple. They are going to the park.';
  const page = await openSite(args, 'contenteditable', [rewrite]);
  const original = await textOf(page, '#plain');
  await page.locator('#plain').click();
  await polish(page, args.serviceWorker);

  await replaceThenUndo(page, async () => (await textOf(page, '#plain')) === rewrite);
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  expect(await textOf(page, '#plain')).toBe(original);
  await page.waitForTimeout(300);
  expect(await textOf(page, '#plain')).toBe(original);
  await expect(page.getByTestId('nib-toast')).toHaveCount(0);
});

test('APL-03: contenteditable selection — only the selected words change', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'contenteditable', ['I have an apple.']);
  await page.locator('#plain').click();
  await page.evaluate(() => {
    const text = document.getElementById('plain')?.firstChild;
    if (!text) throw new Error('no text');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 'i has a apple.'.length);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
  });
  await polish(page, args.serviceWorker);
  await expect(page.getByTestId('nib-scope')).toHaveText('Selected text');

  await replace(page);
  expect(await textOf(page, '#plain')).toBe('I have an apple. Their going to the park.');
});

test('APL-08: a multi-paragraph rewrite in contenteditable becomes paragraphs; Ctrl+Z restores', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite = 'The first paragraph has an error.\n\nThe second paragraph does too.';
  const page = await openSite(args, 'contenteditable', [rewrite]);
  const original = await textOf(page, '#multi');
  await page.locator('#multi').click();
  await polish(page, args.serviceWorker);

  await replace(page);
  expect(await textOf(page, '#multi')).toBe(
    'The first paragraph has an error.\nThe second paragraph does too.',
  );

  await page.keyboard.press('Control+z');
  await expect.poll(() => textOf(page, '#multi')).toBe(original);
});

test('SITE-GM-01, APL-03: a Gmail reply keeps its signature and quote; Insert below goes above the signature', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'contenteditable', ['Hi Sam, can we meet tomorrow?']);
  await page.locator('#mail div').first().click();
  await polish(page, args.serviceWorker);
  await expect(page.getByTestId('nib-scope')).toHaveText('Whole message');

  await replace(page);
  expect(await textOf(page, '#mail')).toBe(
    'Hi Sam, can we meet tomorrow?\n-- Alex, Example Corp\nOn Monday Sam wrote: old quoted text.',
  );
  await expect(page.locator('#mail .gmail_signature')).toHaveText('-- Alex, Example Corp');
  await expect(page.locator('#mail .gmail_quote')).toHaveText(
    'On Monday Sam wrote: old quoted text.',
  );

  await page.getByRole('button', { name: 'Insert below' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Inserted below.');
  expect(await textOf(page, '#mail')).toBe(
    'Hi Sam, can we meet tomorrow?\nHi Sam, can we meet tomorrow?\n-- Alex, Example Corp\nOn Monday Sam wrote: old quoted text.',
  );
});

test('SITE-CL-01, APL-08: ProseMirror — one paragraph goes in as typing; Ctrl+Z undoes through its history', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'prosemirror', ['I have an apple.']);
  const original = await textOf(page, '#pm');
  await page.locator('#pm p').first().click();
  await page.evaluate(() => {
    const text = document.querySelector('#pm p')?.firstChild;
    if (!text) throw new Error('no text');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 'i has a apple.'.length);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
  });
  await polish(page, args.serviceWorker);

  await replace(page);
  expect(await textOf(page, '#pm')).toBe(
    'I have an apple. Their going to the park.\nsecond paragraph has a error.',
  );

  await page.keyboard.press('Control+z');
  await expect.poll(() => textOf(page, '#pm')).toBe(original);
  // Nothing was sent: Enter never fired (SITE-CL-01).
  await expect(page.locator('#sent li')).toHaveCount(0);
});

test('SITE-CL-01, APL-08: ProseMirror — several paragraphs go in as a paste; Ctrl+Z restores both', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const rewrite =
    'I have an apple. They are going to the park.\n\nThe second paragraph has an error.';
  const page = await openSite(args, 'prosemirror', [rewrite]);
  const original = await textOf(page, '#pm');
  await page.locator('#pm p').first().click();
  await polish(page, args.serviceWorker);
  await expect(page.getByTestId('nib-scope')).toHaveText('Whole message');

  await replace(page);
  await expect(page.locator('#pm p')).toHaveCount(2);
  expect(await textOf(page, '#pm')).toBe(
    'I have an apple. They are going to the park.\nThe second paragraph has an error.',
  );

  await page.keyboard.press('Control+z');
  await expect.poll(() => textOf(page, '#pm')).toBe(original);
  await expect(page.locator('#sent li')).toHaveCount(0);
});

test('APL-10: a field that changes what Nib puts in is rolled back; the rewrite goes to the clipboard', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  await args.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ENABLED });
  const page = await openSite(args, 'textarea', ['We were late.']);
  const field = page.locator('#shout');
  const original = await field.inputValue();
  await field.click();
  await polish(page, args.serviceWorker);

  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toContainText('press Ctrl+V');
  await expect(page.getByTestId('nib-toast')).toHaveText('Press Ctrl+V to paste the rewrite.');
  // Never partial text: exactly as it was.
  await expect(field).toHaveValue(original);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('We were late.');
  // The field is selected, ready for Ctrl+V.
  expect(
    await field.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
  ).toEqual([0, original.length]);
});

test('RWR-04: you edit the field before Replace — "Replace anyway" or "Run again"', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'textarea', ['A rewrite.']);
  const field = page.locator('#ta');
  await field.click();
  await polish(page, args.serviceWorker);

  // You type in the field while the panel is open.
  await field.press('End');
  await field.pressSequentially(' More.');
  const edited = await field.inputValue();
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-changed')).toBeVisible();
  await expect(field).toHaveValue(edited);

  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-phase', 'done');
  await expect(page.getByTestId('nib-changed')).toHaveCount(0);

  await field.press('End');
  await field.pressSequentially(' Again.');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByRole('button', { name: 'Replace anyway' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(field).toHaveValue('A rewrite.');
});

test('RWR-16: two rewrites in a row are two undo steps; Back to original undoes both', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'textarea', ['First rewrite.']);
  const field = page.locator('#ta');
  const original = await field.inputValue();
  await field.click();
  await polish(page, args.serviceWorker);
  await replace(page);
  await expect(field).toHaveValue('First rewrite.');

  await args.setScenario({ rewrite: { chunks: ['Second rewrite.'] } });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('nib-output')).toHaveText('Second rewrite.');
  await replace(page);
  await expect(field).toHaveValue('Second rewrite.');

  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue('First rewrite.');
  await page.keyboard.press('Control+y');
  await expect(field).toHaveValue('Second rewrite.');

  await page.getByRole('button', { name: 'Back to original' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Back to the original.');
  await expect(field).toHaveValue(original);
});

test('RWR-16: Back to original in ProseMirror after two rewrites', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'prosemirror', ['One line now.']);
  const original = await textOf(page, '#pm');
  await page.locator('#pm p').first().click();
  await polish(page, args.serviceWorker);
  await replace(page);
  expect(await textOf(page, '#pm')).toBe('One line now.');

  await args.setScenario({ rewrite: { chunks: ['Two\n\nparagraphs now.'] } });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-phase', 'done');
  await replace(page);
  expect(await textOf(page, '#pm')).toBe('Two\nparagraphs now.');

  await page.getByRole('button', { name: 'Back to original' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Back to the original.');
  expect(await textOf(page, '#pm')).toBe(original);
});

test('APL-02: Insert below in a textarea adds a blank line and the rewrite after your text', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'textarea', ['Added text.']);
  const field = page.locator('#ta');
  const original = await field.inputValue();
  await field.click();
  await polish(page, args.serviceWorker);
  await page.getByRole('button', { name: 'Insert below' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Inserted below.');
  await expect(field).toHaveValue(`${original}\n\nAdded text.`);
  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(original);
});

test('APL-01: "Replace anyway" finds your selected words again, or changes nothing', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'textarea', ['I have an apple.']);
  const field = page.locator('#ta');
  await field.click();
  await field.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(0, 'i has a apple.'.length),
  );
  await polish(page, serviceWorker);
  await expect(page.getByTestId('nib-scope')).toHaveText('Selected text');

  // You add words elsewhere: the selected words are still there, once.
  await field.press('End');
  await field.pressSequentially(' Bye.');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByRole('button', { name: 'Replace anyway' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(field).toHaveValue(
    'I have an apple. Their going to the park at 5 pm on May 3. Bye.',
  );

  // Now you change the rewritten words themselves: Nib can't find them and changes nothing.
  await field.press('Home');
  await field.press('Delete');
  const edited = await field.inputValue();
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await page.getByRole('button', { name: 'Replace anyway' }).click();
  await expect(page.getByTestId('nib-status')).toHaveText(
    "Couldn't find your text any more. Select it and open Nib again.",
  );
  await expect(field).toHaveValue(edited);
});

test('RWR-15: the field disappears mid-stream — the panel closes and the request is aborted', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'contenteditable', []);
  await setScenario({ delayMs: 300, rewrite: { chunks: ['a', 'b', 'c', 'd', 'e', 'f'] } });
  await page.locator('#mail div').first().click();
  await pressCommand(serviceWorker, page);
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-output')).toContainText('a');

  // The site closes the compose window.
  await page.evaluate(() => document.getElementById('compose')?.remove());
  await expect(page.getByTestId('nib-panel')).toHaveCount(0);
  await expect.poll(mockCalls).toEqual(['rewrite', 'rewrite.abort']);
});

test('RWR-15: a route change closes the panel', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const page = await openSite(args, 'textarea', ['x']);
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await expect(page.getByTestId('nib-panel')).toBeVisible();
  await page.evaluate(() => {
    location.hash = '#inbox';
  });
  await expect(page.getByTestId('nib-panel')).toHaveCount(0);
});

test('PRV-05: model output that looks like HTML is shown as text and never becomes elements', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const args = { context, extensionId, serviceWorker, setScenario };
  const payload = '<img src=x onerror="document.title=\'pwned\'"><b>bold</b>';
  const page = await openSite(args, 'textarea', [payload]);
  await page.locator('#ta').click();
  await polish(page, serviceWorker);
  await expect(page.getByTestId('nib-output')).toHaveText(payload);
  await expect(page.getByTestId('nib-output').locator('img, b')).toHaveCount(0);
  await replace(page);
  await expect(page.locator('#ta')).toHaveValue(payload);
  expect(await page.title()).not.toBe('pwned');
});
