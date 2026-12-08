import type { Page, Worker } from '@playwright/test';
import type { AdapterInfo, AdapterText } from '../../src/content/test-hook';
import { SAMPLE_LINES } from '../fixtures/sample';
import { expect, test } from './fixtures';
import {
  OTHER,
  contentHook,
  enableSite,
  frameHook,
  nibRunning,
  openSite,
  pressCommand,
  serveFixtures,
  topHook,
} from './sites';

/**
 * Frames and shadow DOM (task 2.10): editors in open shadow roots (FLD-09),
 * in about:blank and srcdoc frames (FLD-10), in a frame from another site
 * (FLD-11), an editable inside an editable (FLD-15), and a closed shadow
 * root Nib can't see into and skips.
 */

type Rect = { left: number; top: number; right: number; bottom: number };

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** The frame and adapter for the field matching `selector`, in whichever frame it is. */
async function findInFrames(
  serviceWorker: Worker,
  page: Page,
  selector: string,
): Promise<{ frameId: number; adapter: AdapterInfo }> {
  let found: { frameId: number; adapter: AdapterInfo } | null = null;
  await expect
    .poll(async () => {
      const answers = await contentHook<AdapterInfo | null>(serviceWorker, page, 'find', selector);
      const hit = answers.find((a) => a.result);
      found = hit ? { frameId: hit.frameId, adapter: hit.result as AdapterInfo } : null;
      return found !== null;
    })
    .toBe(true);
  return found as unknown as { frameId: number; adapter: AdapterInfo };
}

test('FLD-09, FLD-22: an editor and a textarea inside an open shadow root are read, measured and edited, and focus moving between them is seen', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'shadow-dom',
    [],
  );
  // Playwright's CSS locators pierce open shadow roots.
  const editor = page.locator('#shadow-editor');
  await editor.click();
  const { adapter } = await findInFrames(serviceWorker, page, '#shadow-editor');
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', adapter.index);
  expect(text.text).toBe('i has a apple in the shadow.');

  // Where Chrome draws "apple", from a Range inside the shadow root.
  const expected = await page.evaluate(() => {
    const root = document.getElementById('open-host')?.shadowRoot;
    const node = root?.querySelector('#shadow-editor p')?.firstChild as Text;
    const range = document.createRange();
    range.setStart(node, 8);
    range.setEnd(node, 13);
    return Array.from(range.getClientRects(), ({ left, top, right, bottom }) => ({
      left,
      top,
      right,
      bottom,
    }));
  });
  expect(await topHook<Rect[]>(serviceWorker, page, 'rects', adapter.index, 8, 13)).toEqual(
    expected,
  );

  // The selection inside the shadow root is the field's own.
  await page.evaluate(() => {
    const root = document.getElementById('open-host')?.shadowRoot as ShadowRoot & {
      getSelection(): Selection;
    };
    const node = root.querySelector('#shadow-editor p')?.firstChild as Text;
    const range = document.createRange();
    range.setStart(node, 2);
    range.setEnd(node, 5);
    root.getSelection().removeAllRanges();
    root.getSelection().addRange(range);
  });
  expect(await topHook(serviceWorker, page, 'selection', adapter.index)).toEqual({
    start: 2,
    end: 5,
  });

  expect(await topHook(serviceWorker, page, 'replace', adapter.index, 2, 5, 'have', 'has')).toMatch(
    /^applied:/,
  );
  await expect(editor).toHaveText('i have a apple in the shadow.');

  const area = page.locator('#shadow-ta');
  await area.click();
  const textarea = await findInFrames(serviceWorker, page, '#shadow-ta');
  expect(textarea.adapter.kind).toBe('textarea');
  expect(
    await topHook(serviceWorker, page, 'replace', textarea.adapter.index, 0, 5, "They're", 'Their'),
  ).toBe('applied:insert-text');
  await expect(area).toHaveValue("They're going home in the shadow.");
});

test('a closed shadow root is skipped without errors; the hotkey still opens the panel', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'shadow-dom',
    [],
  );
  await page.locator('#closed-host').click();
  // Give Nib time to (not) attach.
  await page.waitForTimeout(300);
  expect(await topHook<AdapterInfo[]>(serviceWorker, page, 'history')).toEqual([]);
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'scratchpad');
});

test('FLD-15: an editable inside another editable belongs to the outer one', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'shadow-dom',
    [],
  );
  await page.locator('#inner').click();
  const { adapter } = await findInFrames(serviceWorker, page, '#outer');
  expect(await topHook(serviceWorker, page, 'find', '#inner')).toBeNull();
  const text = await topHook<AdapterText>(serviceWorker, page, 'text', adapter.index);
  expect(text.paragraphs).toEqual([
    'The outer editor has a error.',
    'The inner editor has one too.',
  ]);
});

test('FLD-10: editors in a srcdoc frame and in a script-built about:blank frame belong to the page and work', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'frames', []);
  for (const [frame, selector, line, fix] of [
    [
      '#srcdoc',
      '#frame-editor',
      'i has a apple in a srcdoc frame.',
      'i have a apple in a srcdoc frame.',
    ],
    [
      '#blank',
      '#blank-editor',
      'Their going to the blank frame.',
      'They are going to the blank frame.',
    ],
  ] as const) {
    const editor = page.frameLocator(frame).locator(selector);
    await editor.click();
    const { frameId, adapter } = await findInFrames(serviceWorker, page, selector);
    expect(frameId, selector).not.toBe(0);
    const text = await frameHook<AdapterText>(serviceWorker, page, frameId, 'text', adapter.index);
    expect(text.text).toBe(line);
    const [start, end, replacement, original] =
      selector === '#frame-editor' ? [2, 5, 'have', 'has'] : [0, 5, 'They are', 'Their'];
    expect(
      await frameHook(
        serviceWorker,
        page,
        frameId,
        'replace',
        adapter.index,
        start,
        end,
        replacement,
        original,
      ),
    ).toMatch(/^applied:/);
    await expect(editor).toHaveText(fix);
  }
});

test('FLD-10: TinyMCE, whose editor is the body of an iframe, is recognised, read and edited', async ({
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
  const body = page.frameLocator('iframe').locator('body#tinymce');
  await expect(body).toContainText('i has a apple');
  await body.click();
  const { frameId, adapter } = await findInFrames(serviceWorker, page, '.mce-content-body');
  expect(frameId).not.toBe(0);
  expect(adapter.quirk).toBe('tinymce');
  const text = await frameHook<AdapterText>(serviceWorker, page, frameId, 'text', adapter.index);
  expect(text.paragraphs).toEqual(SAMPLE_LINES.map((l) => l.replace(/\u00a0/g, ' ')));
  expect(
    await frameHook(serviceWorker, page, frameId, 'replace', adapter.index, 2, 5, 'have', 'has'),
  ).toMatch(/^applied:/);
  await expect(body.locator('p').first()).toHaveText(SAMPLE_LINES[0].replace('has', 'have'));
});

test('FLD-11: a frame from a site you have not enabled is left alone, and works once you enable it', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'frames', []);
  const cross = page.frameLocator('#cross').locator('#cross-editor');
  await cross.click();
  await page.waitForTimeout(300);
  const answers = await contentHook<AdapterInfo | null>(
    serviceWorker,
    page,
    'find',
    '#cross-editor',
  );
  expect(answers.filter((a) => a.result)).toEqual([]);

  await enableSite(context, extensionId, OTHER);
  await page.reload();
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await page.frameLocator('#cross').locator('#cross-editor').click();
  const { frameId, adapter } = await findInFrames(serviceWorker, page, '#cross-editor');
  expect(frameId).not.toBe(0);
  const text = await frameHook<AdapterText>(serviceWorker, page, frameId, 'text', adapter.index);
  expect(text.text).toBe('i has a apple across origins.');
});
