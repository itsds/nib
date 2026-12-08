import type { Page, Worker } from '@playwright/test';
import type { AnchorQuery } from '../../src/core/anchor';
import type { AdapterInfo, AdapterText } from '../../src/content/test-hook';
import { SAMPLE } from '../fixtures/sample';
import { EDITORS, OBJECT, editorAdapter } from './editors';
import { expect, test } from './fixtures';
import { contentHook, frameHook, openSite, serveFixtures, topHook } from './sites';

/**
 * Applier v2 (task 2.11) on every fixture editor: a suggestion's whole round
 * trip, extract → anchor → minimal edit → apply → read back, as Phase 3 will
 * run it. The fixes go next to an emoji, a no-break space, a repeated word,
 * a mention and right-to-left text (docs/TESTING.md section 4, Phase 2).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

interface Fix {
  query: AnchorQuery;
  replacement: string;
  /** What the hook should answer. Default: applied with any strategy. */
  outcome?: string | RegExp;
}

const NBSP = String.fromCharCode(0xa0);
/** APL-11: applied without typing, so no autocomplete opens. */
const NOT_TYPED = /^applied:(paste|beforeinput)$/;

/** Fixes for the sample text every library fixture starts with. */
function sampleFixes(chip: boolean): Fix[] {
  return [
    // A capital and a verb: the edit spans both.
    { query: { original: 'i has', after: ' a apple' }, replacement: 'I have' },
    // One letter goes in, right before an emoji's word.
    { query: { original: 'a apple', before: 'have ', after: ' 🙂' }, replacement: 'an apple' },
    // APL-06: a repeated word goes, with one space.
    { query: { original: 'the the', before: 'and ', after: ' cat' }, replacement: 'the' },
    { query: { original: 'Their', after: ' going' }, replacement: "They're" },
    // APL-11: a `:` doesn't go in typed; the no-break space stays.
    { query: { original: '5 pm', before: 'at ' }, replacement: '5:00 pm', outcome: NOT_TYPED },
    // Right next to a mention.
    { query: { original: 'teh', before: 'about ', after: ' plan' }, replacement: 'the' },
    // APL-05: never across a mention chip.
    ...(chip
      ? [
          {
            query: { original: `ping ${OBJECT} about` },
            replacement: 'ping about',
            outcome: 'island',
          },
        ]
      : []),
    // Inside the right-to-left line.
    { query: { original: 'hello world', before: 'is ' }, replacement: 'Hello World' },
  ];
}

function sampleResult(chip: boolean): string[] {
  return [
    'I have an apple 🙂 and the cat.',
    "They're going to the park at 5:00 pm.",
    `${SAMPLE.mention.before}${chip ? OBJECT : SAMPLE.mention.name} about the plan.`,
    'שלום עולם is Hello World.',
  ];
}

type Hook = <T>(op: string, ...args: unknown[]) => Promise<T>;

/** Runs the fixes in order and checks each answer. */
async function runFixes(hook: Hook, index: number, fixes: Fix[]): Promise<void> {
  for (const fix of fixes) {
    const answer = await hook<string>('fix', index, fix.query, fix.replacement);
    expect(answer, fix.query.original).toMatch(fix.outcome ?? /^applied:/);
  }
}

const top =
  (serviceWorker: Worker, page: Page): Hook =>
  (op, ...args) =>
    topHook(serviceWorker, page, op, ...args);

for (const editor of EDITORS) {
  test(`APL-04, APL-05, APL-06, APL-07, APL-11, APL-13: ${editor.fixture} round trip, next to emoji, nbsp, mentions and RTL`, async ({
    context,
    extensionId,
    serviceWorker,
    setScenario,
  }) => {
    const page = await openSite(
      { context, extensionId, serviceWorker, setScenario },
      editor.fixture,
      [],
    );
    const { index } = await editorAdapter(page, serviceWorker, editor.selector);
    const hook = top(serviceWorker, page);
    await runFixes(hook, index, sampleFixes(editor.chip));
    const text = await hook<AdapterText>('text', index);
    expect(text.paragraphs).toEqual(sampleResult(editor.chip));
    // Only the changed characters were edited: the no-break space you typed is still there.
    expect(text.dom).toContain(`5:00${NBSP}pm`);
    if (editor.chip) await expect(page.locator(editor.selector)).toContainText(SAMPLE.mention.name);
    if (editor.fixture === 'quill') {
      // APL-11: the paste left no autocomplete open; typing a `:` would have opened it.
      const popup = page.locator('#quill-popup');
      await expect(popup).toBeHidden();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' :sm');
      await expect(popup).toBeVisible();
      await page.keyboard.press('Escape');
    }
  });
}

test('APL-04, APL-11: TinyMCE round trip inside its iframe', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'tinymce-iframe',
    [],
  );
  await page.frameLocator('iframe').locator('body#tinymce').click();
  let found: { frameId: number; adapter: AdapterInfo } | null = null;
  await expect
    .poll(async () => {
      const answers = await contentHook<AdapterInfo | null>(
        serviceWorker,
        page,
        'find',
        '.mce-content-body',
      );
      const hit = answers.find((a) => a.result);
      found = hit ? { frameId: hit.frameId, adapter: hit.result as AdapterInfo } : null;
      return found !== null;
    })
    .toBe(true);
  const { frameId, adapter } = found as unknown as { frameId: number; adapter: AdapterInfo };
  const hook: Hook = (op, ...args) => frameHook(serviceWorker, page, frameId, op, ...args);
  await runFixes(hook, adapter.index, sampleFixes(false));
  const text = await hook<AdapterText>('text', adapter.index);
  expect(text.paragraphs).toEqual(sampleResult(false));
  // TinyMCE itself turns a no-break space next to a paste into a space: the text reads the same.
});

test('ProseMirror round trip, block by block', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'prosemirror',
    [],
  );
  const { index } = await editorAdapter(page, serviceWorker, '#pm');
  const hook = top(serviceWorker, page);
  await runFixes(hook, index, [
    { query: { original: 'i has', after: ' a apple' }, replacement: 'I have' },
    { query: { original: 'a apple' }, replacement: 'an apple' },
    { query: { original: 'Their', after: ' going' }, replacement: "They're" },
    { query: { original: 'a error' }, replacement: 'an error' },
  ]);
  const text = await hook<AdapterText>('text', index);
  expect(text.paragraphs).toEqual([
    "I have an apple. They're going to the park.",
    'second paragraph has an error.',
  ]);
});

test('APL-04, APL-05: a plain contenteditable round trip keeps the bold, the link and the mention chip', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'contenteditable',
    [],
  );
  const { index } = await editorAdapter(page, serviceWorker, '#rich');
  const hook = top(serviceWorker, page);
  await runFixes(hook, index, [
    { query: { original: 'i has', after: ' a apple' }, replacement: 'I have' },
    // The fix starts outside the bold and ends inside it.
    { query: { original: 'a apple', before: 'have ' }, replacement: 'an apple' },
    { query: { original: 'Their', after: ' going' }, replacement: "They're" },
    { query: { original: `ping ${OBJECT}` }, replacement: 'ping Sam', outcome: 'island' },
  ]);
  const text = await hook<AdapterText>('text', index);
  expect(text.paragraphs[0]).toBe("I have an apple. They're going to the park.");
  const field = page.locator('#rich');
  await expect(field.locator('b')).toHaveText('apple');
  await expect(field.locator('a')).toHaveText('the link');
  await expect(field.locator('.mention')).toHaveText('@sam');
});

test('APL-06, TXT-13: a Gmail-like compose round trip leaves the signature and the quote alone', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'gmail-like',
    [],
  );
  const { index } = await editorAdapter(page, serviceWorker, '#body-1');
  const hook = top(serviceWorker, page);
  await runFixes(hook, index, [
    { query: { original: 'tomorow' }, replacement: 'tomorrow' },
    { query: { original: 'I has', after: ' the' }, replacement: 'I have' },
    { query: { original: 'the the', after: ' agenda' }, replacement: 'the' },
  ]);
  const text = await hook<AdapterText>('text', index);
  expect(text.paragraphs).toEqual([
    'hi sam, can we meet tomorrow at 3 pm?',
    'I have the agenda ready.',
  ]);
  const body = page.locator('#body-1');
  await expect(body.locator('.gmail_signature')).toHaveText('-- Alex, Example Corp');
  await expect(body.locator('.gmail_attr')).toHaveText('On Mon, Sam wrote:');
});

test('APL-02, APL-07, TXT-09: a textarea round trip edits only what changes', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  const { index } = await editorAdapter(page, serviceWorker, '#ta');
  const hook = top(serviceWorker, page);
  await runFixes(hook, index, [
    { query: { original: 'i has', after: ' a apple' }, replacement: 'I have' },
    { query: { original: 'a apple' }, replacement: 'an apple' },
    { query: { original: 'Their', after: ' going' }, replacement: "They're" },
    { query: { original: '5 pm' }, replacement: '5:00 pm' },
    // Says what it already says.
    { query: { original: 'May 3' }, replacement: 'May 3', outcome: 'unchanged' },
  ]);
  await expect(page.locator('#ta')).toHaveValue(
    /^I have an apple\. They're going to the park at 5:00.pm on May 3\.$/,
  );
});

test('APL-12: a field that became read-only before the fix is left alone', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  const { index } = await editorAdapter(page, serviceWorker, '#ta');
  const field = page.locator('#ta');
  const before = await field.inputValue();
  await field.evaluate((el: HTMLTextAreaElement) => {
    el.readOnly = true;
  });
  const hook = top(serviceWorker, page);
  expect(await hook('fix', index, { original: 'a apple' }, 'an apple')).toBe('blocked');
  await expect(field).toHaveValue(before);
});
