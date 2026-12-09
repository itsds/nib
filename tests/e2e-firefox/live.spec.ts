import type { Page } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import { editorAdapter } from '../e2e/editors';
import { TEH, underlinesIn } from '../e2e/live-helpers';
import { polish, serveFixtures, topHook } from '../e2e/sites';
import { expect, test } from './fixtures';
import { cardFor, layerStyles, openSite, textOf, words, write } from './helpers';

/**
 * Live checks, cards, the Badge and Fix all in Firefox, with MockEngine
 * (task 6a.9). Nib's content script works through Firefox's Xray wrappers:
 * its styles must apply (FFX-07) and the Applier's events must reach each
 * editor (FFX-13).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const HAS = {
  ...TEH,
  original: 'has',
  replacements: ['have'],
  category: 'grammar' as const,
  explanation: 'Use "have" with "I".',
};

test('FFX-07, FFX-13: underlines and a styled card; Accept fixes through the Applier and Ctrl+Z restores; Fix all', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'chat');
  await setScenario({ check: { issues: [TEH, HAS] } });
  const drawn = await write(page, serviceWorker, '#composer', 'I has seen teh cat', 2);
  expect(words(drawn).sort()).toEqual(['has', 'teh']);

  const badge = page.getByTestId('nib-badge');
  await expect(badge).toHaveAttribute('data-state', 'issues');
  await expect(badge).toHaveText('2');

  const card = await cardFor(page, drawn.find((d) => d.original === 'teh') as UnderlineInfo);
  // FFX-07: Nib's stylesheet applied, whichever way it went in.
  const looks = await layerStyles(page);
  expect(['adopted', 'element']).toContain(looks.styles);
  expect(looks.card).toBe('fixed');

  // FFX-13: Accept goes in through the Applier and reads back right.
  await card.getByTestId('nib-card-fix').first().click();
  await expect(page.locator('#composer')).toHaveValue('I has seen the cat');
  await expect
    .poll(async () => words(await underlinesIn(serviceWorker, page, 'composer')))
    .toEqual(['has']);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#composer')).toHaveValue('I has seen teh cat');
  await expect
    .poll(async () => (await underlinesIn(serviceWorker, page, 'composer')).length)
    .toBe(2);

  // Fix all from the Badge's list.
  await badge.click();
  const list = page.getByTestId('nib-issues');
  await expect(list.getByTestId('nib-fix-all')).toHaveText('Fix all (2)');
  await list.getByTestId('nib-fix-all').click();
  await expect(page.getByTestId('nib-toast')).toHaveText('Applied 2 of 2');
  await expect(page.locator('#composer')).toHaveValue('I have seen the cat');
  await expect(badge).toHaveAttribute('data-state', 'ok');
});

/** Polish, then Replace, in the field that has focus. */
async function rewriteHere(page: Page, serviceWorker: Parameters<typeof polish>[1]) {
  await polish(page, serviceWorker);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
}

test('FFX-13: a rewrite goes into a textarea, a contenteditable and ProseMirror, and Ctrl+Z restores each', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}) => {
  const setup = { context, nib, serviceWorker, setScenario };
  const rewrite = 'I have an apple.';

  const textarea = await openSite(setup, 'textarea', [rewrite]);
  const ta = textarea.locator('#ta');
  const before = await ta.inputValue();
  await ta.click();
  await rewriteHere(textarea, serviceWorker);
  await expect(ta).toHaveValue(rewrite);
  await textarea.keyboard.press('Control+z');
  await expect(ta).toHaveValue(before);
  await textarea.close();

  const rich = await openSite(setup, 'contenteditable', [rewrite]);
  const original = await textOf(rich, '#plain');
  await rich.locator('#plain').click();
  await rewriteHere(rich, serviceWorker);
  expect(await textOf(rich, '#plain')).toBe(rewrite);
  await rich.keyboard.press('Control+z');
  await expect.poll(() => textOf(rich, '#plain')).toBe(original);
  await rich.close();

  // ProseMirror takes the paragraph as typing through its own beforeinput handling.
  const pm = await openSite(setup, 'prosemirror', [rewrite]);
  const pmBefore = await textOf(pm, '#pm');
  await pm.locator('#pm p').first().click();
  await pm.evaluate(() => {
    const text = document.querySelector('#pm p')?.firstChild;
    if (!text) throw new Error('no text');
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 'i has a apple.'.length);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
  });
  await rewriteHere(pm, serviceWorker);
  expect(await textOf(pm, '#pm')).toBe(
    'I have an apple. Their going to the park.\nsecond paragraph has a error.',
  );
  await pm.keyboard.press('Control+z');
  await expect.poll(() => textOf(pm, '#pm')).toBe(pmBefore);
});

for (const editor of [
  { fixture: 'lexical', selector: '#lexical' },
  { fixture: 'quill', selector: '#quill' },
  { fixture: 'slate', selector: '#slate' },
  { fixture: 'draft', selector: '.public-DraftEditor-content' },
  { fixture: 'ckeditor5', selector: '.ck-editor__editable' },
]) {
  test(`FFX-13: ${editor.fixture} takes a fix through the Applier`, async ({
    context,
    nib,
    serviceWorker,
    setScenario,
  }) => {
    const page = await openSite({ context, nib, serviceWorker, setScenario }, editor.fixture);
    const adapter = await editorAdapter(page, serviceWorker, editor.selector);
    const result = await topHook<string>(
      serviceWorker,
      page,
      'fix',
      adapter.index,
      { original: 'Their' },
      'They are',
    );
    expect(result).toMatch(/^applied:/);
    await expect(page.locator(editor.selector)).toContainText('They are going');
  });
}

test('PRV-07, FFX-07: on a page with a strict CSP Nib attaches, styles its UI and edits, with no violation', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}) => {
  const rewrite = 'I have an apple.';
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'strict-csp', [
    rewrite,
  ]);
  const editor = await editorAdapter(page, serviceWorker, '#csp-editor');
  expect(
    await topHook<string>(
      serviceWorker,
      page,
      'fix',
      editor.index,
      { original: 'Their' },
      'They are',
    ),
  ).toMatch(/^applied:/);
  await expect(page.locator('#csp-editor')).toHaveText('They are going to the park today.');

  const field = page.locator('#csp-ta');
  await field.click();
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toBeVisible();
  // Styled: a laid-out, round button, not a bare default one.
  expect((await badge.boundingBox())?.width).toBeGreaterThan(8);
  expect(await badge.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('50%');

  await polish(page, serviceWorker);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(field).toHaveValue(rewrite);
  expect(
    await page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations),
  ).toEqual([]);
});

test('USR-03: "Add to Nib\'s dictionary" from the context menu takes the underline away', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'chat');
  await setScenario({ check: { issues: [TEH] } });
  await write(page, serviceWorker, '#note', 'Remember to buy teh milk', 1);
  const result = await nib.background(
    (url: string, text: string) =>
      (
        globalThis as unknown as {
          nibTest: { dictionaryMenu(u: string, s: string): Promise<string> };
        }
      ).nibTest.dictionaryMenu(url, text),
    page.url(),
    'teh',
  );
  expect(result).toBe('added');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);
});
