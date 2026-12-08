import type { Page, Worker } from '@playwright/test';
import type { AdapterInfo, AdapterText } from '../../src/content/test-hook';
import { expect, test } from './fixtures';
import { openSite, polish, serveFixtures, topHook } from './sites';

/**
 * Editor adapters (task 2.8) in Chrome: reading, measuring and replacing
 * through the adapter, and the adapter's life cycle when a site removes or
 * re-creates its editor (FLD-13, FLD-19, FLD-21). The content script's
 * E2E-only hook reports what the adapters see.
 */

type Rect = { left: number; top: number; right: number; bottom: number };

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** The live adapter for the field matching `selector`, once Nib has attached one. */
async function adapterFor(
  serviceWorker: Worker,
  page: Page,
  selector: string,
): Promise<AdapterInfo> {
  let found: AdapterInfo | null = null;
  await expect
    .poll(async () => {
      found = await topHook<AdapterInfo | null>(serviceWorker, page, 'find', selector);
      return found !== null;
    })
    .toBe(true);
  return found as unknown as AdapterInfo;
}

const inside = (rect: Rect, box: Rect) =>
  rect.left >= box.left - 1 &&
  rect.right <= box.right + 1 &&
  rect.top >= box.top - 1 &&
  rect.bottom <= box.bottom + 1;

test('a textarea adapter reads the value, gives the selection, measures a word and replaces it', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  const field = page.locator('#ta');
  await field.click();
  const { index, kind } = await adapterFor(serviceWorker, page, '#ta');
  expect(kind).toBe('textarea');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', index);
  expect(text.text).toBe('i has a apple. Their going to the park at 5 pm on May 3.');
  expect(text.liveCheck).toEqual({ on: true });

  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  expect(await topHook(serviceWorker, page, 'selection', index)).toEqual({ start: 2, end: 5 });

  const start = text.text.indexOf('apple');
  const rects = await topHook<Rect[]>(serviceWorker, page, 'rects', index, start, start + 5);
  expect(rects).toHaveLength(1);
  const box = await field.evaluate((el) => el.getBoundingClientRect().toJSON() as Rect);
  expect(inside(rects[0] as Rect, box)).toBe(true);

  expect(await topHook(serviceWorker, page, 'replace', index, 2, 5, 'have', 'has')).toBe(
    'applied:insert-text',
  );
  await expect(field).toHaveValue('i have a apple. Their going to the park at 5 pm on May 3.');
  // The span no longer says what the caller expected: nothing changes.
  expect(await topHook(serviceWorker, page, 'replace', index, 2, 5, 'had', 'has')).toBe('stale');
});

test('FLD-16: a contenteditable adapter measures a word where Chrome draws it and replaces it inside formatting', async ({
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
  const field = page.locator('#rich');
  await field.click();
  const { index } = await adapterFor(serviceWorker, page, '#rich');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', index);
  // The @sam mention chip is one opaque character.
  expect(text.text).toContain(`ping ${String.fromCharCode(0xfffc)}.`);
  expect(text.paragraphs).toHaveLength(5);
  const word = 'apple';
  const start = text.text.indexOf(word);
  expect(start).toBeGreaterThan(-1);
  const rects = await topHook<Rect[]>(
    serviceWorker,
    page,
    'rects',
    index,
    start,
    start + word.length,
  );
  // Chrome's own rects for the same word, from a Range over its text node.
  const expected = await field.evaluate((host, needle) => {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node as Text).data.indexOf(needle);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      return Array.from(range.getClientRects(), ({ left, top, right, bottom }) => ({
        left,
        top,
        right,
        bottom,
      }));
    }
    return [];
  }, word);
  expect(rects).toEqual(expected);

  const result = await topHook(
    serviceWorker,
    page,
    'replace',
    index,
    start,
    start + word.length,
    'pear',
    word,
  );
  expect(result).toBe('applied:insert-text');
  // The new word is still bold.
  await expect(field.locator('b')).toHaveText('pear');
});

test('FLD-13: closing a compose window destroys its adapter and disconnects its observers', async ({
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
  await page.locator('#mail').click();
  const { index } = await adapterFor(serviceWorker, page, '#mail');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', index);
  // Quotes and signatures are not part of what Nib reads (TXT-13).
  expect(text.text).toBe('hi sam, can we meet tomorow?');

  await page.locator('#close-compose').click();
  await expect
    .poll(async () => (await topHook<AdapterInfo[]>(serviceWorker, page, 'history'))[index])
    .toMatchObject({ destroyed: true, watching: 0 });
  expect(await topHook(serviceWorker, page, 'find', '#mail')).toBeNull();
  await expect(page.getByTestId('nib-badge')).toHaveCount(0);
});

test('FLD-14: several fields on one page each keep their own adapter and state', async ({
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
  await page.locator('#plain').click();
  const plain = await adapterFor(serviceWorker, page, '#plain');
  await page.locator('#mail').click();
  const mail = await adapterFor(serviceWorker, page, '#mail');
  expect(mail.index).not.toBe(plain.index);
  const mailBefore = await topHook<AdapterText>(serviceWorker, page, 'text', mail.index);

  // A fix in one field leaves the other alone.
  expect(
    await topHook<string>(serviceWorker, page, 'fix', plain.index, { original: 'i has' }, 'I have'),
  ).toMatch(/^applied:/);
  await expect(page.locator('#plain')).toHaveText('I have a apple. Their going to the park.');
  const mailAfter = await topHook<AdapterText>(serviceWorker, page, 'text', mail.index);
  expect(mailAfter).toEqual(mailBefore);

  // Back in the first field: the same adapter, which saw the edit.
  await page.locator('#plain').click();
  expect((await adapterFor(serviceWorker, page, '#plain')).index).toBe(plain.index);
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', plain.index);
  expect(text.text).toBe('I have a apple. Their going to the park.');

  // Closing the compose window takes only its own adapter.
  await page.locator('#close-compose').click();
  await expect
    .poll(async () => (await topHook<AdapterInfo[]>(serviceWorker, page, 'history'))[mail.index])
    .toMatchObject({ destroyed: true });
  const history = await topHook<AdapterInfo[]>(serviceWorker, page, 'history');
  expect(history[plain.index]).toMatchObject({ destroyed: false });
});

test('FLD-21: an editor that is re-created while you type gets a new adapter; the old one is disposed of', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await page.locator('#remount').click();
  const first = await adapterFor(serviceWorker, page, '#remount');
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect
    .poll(
      async () =>
        (await topHook<AdapterInfo | null>(serviceWorker, page, 'find', '#remount'))?.index,
    )
    .toBeGreaterThan(first.index);
  await page.keyboard.type('?');
  await expect(page.locator('#remount')).toHaveValue('She dont know.!?');
  await expect
    .poll(async () => {
      const history = await topHook<AdapterInfo[]>(serviceWorker, page, 'history');
      const mine = history.filter((a) => a.id === 'remount');
      return {
        live: mine.filter((a) => !a.destroyed).length,
        leaks: mine.filter((a) => a.destroyed && a.watching).length,
      };
    })
    .toEqual({ live: 1, leaks: 0 });
  const current = await adapterFor(serviceWorker, page, '#remount');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', current.index);
  expect(text.text).toBe('She dont know.!?');
  // The Badge follows the new element.
  await expect(page.getByTestId('nib-badge')).toBeVisible();
});

test('FLD-19: a field over 50,000 characters is not checked live, says why, and a selection can still be rewritten', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    'A short draft.',
  ]);
  const field = page.locator('#long');
  await field.click();
  const { index } = await adapterFor(serviceWorker, page, '#long');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', index);
  expect(text.dom.length).toBeGreaterThan(50_000);
  expect(text.liveCheck).toEqual({ on: false, reason: 'too-long' });
  await expect(page.getByTestId('nib-badge')).toHaveAttribute(
    'title',
    /more than 50,000 characters/,
  );

  await field.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(0, 'A long draft.'.length),
  );
  await polish(page, serviceWorker);
  await expect(page.getByTestId('nib-scope')).toHaveText('Selected text');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.value.slice(0, 28))).toBe(
    'A short draft. A long draft.',
  );
});
