import type { BrowserContext, ConsoleMessage, Page, Worker } from '@playwright/test';
import type { MockScenarioInput } from '../../src/engine/mock';
import {
  DOCS,
  DOC_TEXT,
  DOC_URL,
  NO_PAGE_EVENTS,
  copyAll,
  docState,
  docText,
  focusedId,
  pageEvents,
  serveCanvasEditor,
} from './canvas';
import { CANARY, filesWith, profilePath } from './disk';
import { TEH } from './live-helpers';
import { expect, test } from './fixtures';
import {
  OTHER,
  enableSite,
  fromExtensionPage,
  grantOrigin,
  nibRunning,
  pressCommand,
  serveFixtures,
} from './sites';

/**
 * Phase 6d: the clipboard workflow on Google Docs and other canvas editors,
 * with MockEngine. The canvas-editor fixture answers at a Google Docs address
 * (tests/e2e/canvas.ts). You copy in the document, press the hotkey, paste
 * into Nib's panel, choose a mode, press Copy and paste back. Nib reads
 * nothing from the page and never edits it.
 *
 * `grantOrigin` stands in for the one-time `activeTab` grant Chrome gives
 * when you press the hotkey; it doesn't turn the site on.
 */

const MOCK_KEY = 'sk-ant-api03-e2e-mock-key';
const REWRITE = 'I have an apple. The meeting is tomorrow.';
const CHUNKS = ['I have an apple. ', 'The meeting is tomorrow.'];
const MAC = process.platform === 'darwin';
const COPY_KEY = MAC ? 'Cmd+C' : 'Ctrl+C';
const PASTE_KEY = MAC ? 'Cmd+V' : 'Ctrl+V';

interface Setup {
  context: BrowserContext;
  extensionId: string;
  setScenario: (scenario: MockScenarioInput) => Promise<void>;
}

/** A document at the Google Docs address, with access as the hotkey gives it; Nib not running yet. */
async function openDoc(
  { context, extensionId, setScenario }: Setup,
  {
    scenario = { rewrite: { chunks: CHUNKS } },
    key = true,
  }: {
    scenario?: MockScenarioInput;
    key?: boolean;
  } = {},
): Promise<Page> {
  await serveCanvasEditor(context);
  await setScenario(scenario);
  if (key) await fromExtensionPage(context, { type: 'key.set', apiKey: MOCK_KEY });
  await grantOrigin(context, extensionId, DOCS);
  const page = await context.newPage();
  await page.goto(DOC_URL);
  await expect(page.locator('#model')).toHaveText(DOC_TEXT);
  return page;
}

/** Each frame of the tab: its address and whether a Nib content script answers there. */
async function framesOf(serviceWorker: Worker, page: Page) {
  const frames = await serviceWorker.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    if (tab?.id === undefined) throw new Error('no tab');
    const tabId = tab.id;
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => location.href,
    });
    const out: { frameId: number; url: unknown; nib: boolean }[] = [];
    for (const r of results) {
      let nib = false;
      try {
        const reply: unknown = await chrome.tabs.sendMessage(
          tabId,
          { type: 'nib.ping' },
          { frameId: r.frameId },
        );
        nib = (reply as { pong?: boolean } | undefined)?.pong === true;
      } catch {
        // Nothing listens in that frame.
      }
      out.push({ frameId: r.frameId, url: r.result, nib });
    }
    return out;
  }, page.url());
  // The input frame is built with document.open(), so it has the page's address too.
  return frames.sort((a, b) => a.frameId - b.frameId).map(({ url, nib }) => ({ url, nib }));
}

/** Nib in the top frame; nothing in the editor's input frame. */
const ONLY_TOP = [
  { url: DOC_URL, nib: true },
  { url: DOC_URL, nib: false },
];

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

test('CLP-01, CLP-03, CLP-06, CLP-10: copy in Google Docs, the hotkey, paste, Polish, Copy, paste back', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc({ context, extensionId, setScenario });
  await copyAll(page);
  // PRV-01: nothing of Nib's runs on the page before you press the hotkey.
  expect(await nibRunning(serviceWorker, page)).toBe(false);

  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await expect(panel).toHaveAttribute('data-scope', 'clipboard');
  await expect(panel.getByTestId('nib-scope')).toHaveText('From your clipboard');
  const box = panel.getByRole('textbox', { name: 'Text to rewrite' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('');
  await expect(box).toHaveAttribute('placeholder', `Press ${PASTE_KEY} to paste your text`);
  await expect(panel.getByTestId('nib-step')).toHaveText(
    `Copy your text in your document (${COPY_KEY}), then press ${PASTE_KEY} here.`,
  );
  await expect(panel.getByRole('button', { name: 'Polish' })).toBeDisabled();
  // CLP-02: the script went into the top frame only.
  expect(await framesOf(serviceWorker, page)).toEqual(ONLY_TOP);

  // CLP-03: the paste shows in the box; nothing is sent until a mode.
  await page.keyboard.press('ControlOrMeta+V');
  await expect(box).toHaveValue(DOC_TEXT);
  await expect(panel.getByTestId('nib-step')).toHaveText('Choose how to rewrite it.');
  expect(await mockCalls()).toEqual([]);

  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done');
  await expect(panel.getByTestId('nib-output')).toHaveText(REWRITE);
  await expect(panel.getByTestId('nib-step')).toHaveText(
    `Press Copy, then ${PASTE_KEY} in your document.`,
  );
  expect(await mockCalls()).toEqual(['rewrite']);

  // CLP-06: Copy closes the panel and takes you back to the document, its selection kept.
  await panel.getByRole('button', { name: 'Copy' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('nib-toast')).toHaveText(
    `Copied. Press ${PASTE_KEY} in your document.`,
  );
  expect(await focusedId(page)).toBe('input-frame');
  expect(await docState(page)).toMatchObject({ start: '0', end: String(DOC_TEXT.length) });
  expect(await docText(page)).toBe(DOC_TEXT);

  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('#model')).toHaveText(REWRITE);
  expect((await docState(page)).pastes).toBe('1');

  // CLP-10: nothing typed, pasted or copied in the panel reached the page.
  expect(await pageEvents(page)).toEqual(NO_PAGE_EVENTS);
  expect(await mockCalls()).toEqual(['rewrite']);
});

test('CLP-02, CLP-12: with Google Docs one of your sites, its canvas page reads nothing and runs only the clipboard panel', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  await serveCanvasEditor(context);
  await setScenario({
    check: { issues: [TEH] },
    rewrite: { chunks: CHUNKS },
  });
  await fromExtensionPage(context, { type: 'key.set', apiKey: MOCK_KEY });
  await enableSite(context, extensionId, DOCS);
  const page = await context.newPage();
  await page.goto(DOC_URL);
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  // The top frame runs the clipboard panel; the editor's input frame runs nothing.
  expect(await framesOf(serviceWorker, page)).toEqual(ONLY_TOP);

  // Typing in the document starts no check and shows no Badge.
  await page.locator('#page').click();
  await page.keyboard.type(' Teh end.');
  await expect(page.locator('#model')).toHaveText(`${DOC_TEXT} Teh end.`);
  await page.waitForTimeout(1_500);
  expect(await mockCalls()).toEqual([]);
  await expect(page.getByTestId('nib-badge')).toHaveCount(0);

  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-scope', 'clipboard');
  await expect(page.getByRole('textbox', { name: 'Text to rewrite' })).toHaveValue('');
  expect(await mockCalls()).toEqual([]);
});

test('CLP-08, USR-07: the hotkey again closes the panel and puts focus back; once more opens a fresh, empty one', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc({ context, extensionId, setScenario });
  await copyAll(page);
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  const box = panel.getByRole('textbox', { name: 'Text to rewrite' });
  await page.keyboard.press('ControlOrMeta+V');
  await expect(box).toHaveValue(DOC_TEXT);

  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(panel).toHaveCount(0);
  expect(await focusedId(page)).toBe('input-frame');

  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(panel).toHaveCount(1);
  await expect(box).toHaveValue('');
  await expect(box).toBeFocused();
  expect(await mockCalls()).toEqual([]);
});

test('CLP-17, RWR-03: Esc while it rewrites cancels it, copies nothing and puts focus back', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc(
    { context, extensionId, setScenario },
    { scenario: { delayMs: 1_000, rewrite: { chunks: CHUNKS } } },
  );
  await copyAll(page);
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await page.keyboard.press('ControlOrMeta+V');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel).toHaveAttribute('data-phase', /thinking|streaming/);

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect.poll(mockCalls).toEqual(['rewrite', 'rewrite.abort']);
  expect(await focusedId(page)).toBe('input-frame');
  await expect(page.getByTestId('nib-toast')).toHaveCount(0);

  // The clipboard still holds what you copied: pasting gives your own text back.
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('#model')).toHaveText(DOC_TEXT);
});

test('CLP-04: a copy with no text: the panel says so and the modes stay off', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc({ context, extensionId, setScenario });
  // A click leaves an empty selection: Ctrl+C copies nothing.
  await page.locator('#page').click();
  await page.keyboard.press('ControlOrMeta+C');
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(panel.getByTestId('nib-no-text')).toHaveText(
    `Your clipboard had no text. Copy your text in your document (${COPY_KEY}) first, then press ${PASTE_KEY} here.`,
  );
  await expect(panel.getByRole('button', { name: 'Polish' })).toBeDisabled();
  expect(await mockCalls()).toEqual([]);
});

test('CLP-05, RWR-10: a paste over 20,000 characters says to copy a part, keeps it in the box and sends nothing', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc({ context, extensionId, setScenario });
  const long = 'Lorem ipsum dolor sit amet. '.repeat(715).slice(0, 20_005);
  await page.evaluate(
    (value) =>
      (window as unknown as { canvasEditor: { setText(v: string): void } }).canvasEditor.setText(
        value,
      ),
    long,
  );
  await copyAll(page);
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(panel.getByTestId('nib-too-long')).toHaveText(
    'This text is 20,005 characters long. Copy a part of up to 20,000 characters and paste it here.',
  );
  await expect(panel.getByRole('textbox', { name: 'Text to rewrite' })).toHaveValue(long);
  await expect(panel.getByRole('button', { name: 'Polish' })).toHaveCount(0);
  expect(await mockCalls()).toEqual([]);
});

test('CLP-14, RWR-13: a cut-off rewrite isn’t copied until you tick "Allow Copy anyway"', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openDoc(
    { context, extensionId, setScenario },
    { scenario: { rewrite: { chunks: ['I have an'], stopReason: 'max_tokens' } } },
  );
  await copyAll(page);
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await page.keyboard.press('ControlOrMeta+V');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done');
  await expect(panel.getByTestId('nib-warning')).toHaveAttribute('data-kind', 'incomplete');
  const copy = panel.getByRole('button', { name: 'Copy' });
  await expect(copy).toBeDisabled();
  await expect(panel.getByTestId('nib-step')).toHaveText(
    'The rewrite was cut off. Retry, or tick "Allow Copy anyway".',
  );

  await panel.getByLabel('Allow Copy anyway').check();
  await copy.click();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('#model')).toHaveText('I have an');
});

test('CLP-18: an editor Nib doesn’t know gets the in-page Scratchpad with the same steps and Copy', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await setScenario({ rewrite: { chunks: CHUNKS } });
  await fromExtensionPage(context, { type: 'key.set', apiKey: MOCK_KEY });
  await grantOrigin(context, extensionId, OTHER);
  const page = await context.newPage();
  await page.goto(`${OTHER}/canvas-editor.html`);
  await copyAll(page);

  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await expect(panel).toHaveAttribute('data-scope', 'scratchpad');
  await expect(panel.getByTestId('nib-step')).toHaveText(
    `Copy your text (${COPY_KEY}), then press ${PASTE_KEY} here.`,
  );
  await page.keyboard.press('ControlOrMeta+V');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done');
  await expect(panel.getByTestId('nib-step')).toHaveText(
    `Press Copy, then ${PASTE_KEY} where you want it.`,
  );

  await panel.getByRole('button', { name: 'Copy' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('nib-toast')).toHaveText(
    `Copied. Press ${PASTE_KEY} where you want it.`,
  );
  expect(await focusedId(page)).toBe('input-frame');
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('#model')).toHaveText(REWRITE);
  expect(await pageEvents(page)).toEqual(NO_PAGE_EVENTS);
});

test('CLP-19, LTE-01: with no API key the panel says so before you paste; a mode shows the key error and calls nothing', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc({ context, extensionId, setScenario }, { key: false });
  await copyAll(page);
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await expect(panel.getByTestId('nib-needs-key')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Add your key' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+V');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel.getByTestId('nib-error')).toHaveAttribute('data-code', 'NO_KEY');
  expect(await mockCalls()).toEqual([]);
});

test('CLP-09, PRV-04: the text you paste and the rewrite never reach the disk or a log', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(60_000);
  const lines: string[] = [];
  const keep = (message: ConsoleMessage) => lines.push(message.text());
  context.on('console', keep);
  serviceWorker.on('console', keep);

  // Words found nowhere else; the rewrite streams its word in two pieces, so
  // only Nib, if it kept the text, would put it together.
  const pasted = 'Quorvexil';
  const written = 'Thandrimoss';
  const page = await openDoc(
    { context, extensionId, setScenario },
    {
      scenario: {
        rewrite: { chunks: [written.slice(0, 5), `${written.slice(5)} has the plan.`] },
      },
    },
  );
  await page.evaluate(
    (value) =>
      (window as unknown as { canvasEditor: { setText(v: string): void } }).canvasEditor.setText(
        value,
      ),
    `${pasted} has teh plan.`,
  );
  await copyAll(page);
  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await page.keyboard.press('ControlOrMeta+V');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done');
  await panel.getByRole('button', { name: 'Copy' }).click();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('#model')).toHaveText(`${written} has the plan.`);

  // The control: something Nib's background does write is found.
  await serviceWorker.evaluate((canary) => chrome.storage.local.set({ 'nib.e2e': canary }), CANARY);
  const profile = await profilePath(await context.newPage());
  await expect
    .poll(() => filesWith(profile, CANARY), { message: 'the scan finds storage.local on disk' })
    .toEqual([expect.stringMatching(/^Local Extension Settings/)]);

  expect(await filesWith(profile, pasted), 'the pasted text on disk').toEqual([]);
  expect(await filesWith(profile, written), 'the rewrite on disk').toEqual([]);
  const diag = JSON.stringify(await fromExtensionPage(context, { type: 'diag.list' }));
  expect(diag).not.toContain(pasted);
  expect(diag).not.toContain(written);
  expect(lines.filter((line) => line.includes(pasted) || line.includes(written))).toEqual([]);
});

test('CLP-15: on Google Docs the popup says how, with your hotkey, and keeps the Scratchpad', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openDoc({ context, extensionId, setScenario });
  const tabId = await serviceWorker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)?.id ?? -1,
    page.url(),
  );
  // Playwright can't click the toolbar button: the E2E build opens the popup as a tab.
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
  const card = popup.getByTestId('nib-popup-site');
  await expect(card).toHaveAttribute('data-kind', 'canvas');
  await expect(card).toContainText('Rewrite here with copy and paste.');
  const steps = popup.getByTestId('nib-popup-canvas-steps').getByRole('listitem');
  await expect(steps).toHaveText([
    `Copy your text in your document (${COPY_KEY}).`,
    "Press Ctrl+Shift+Space: Nib's panel opens on the page.",
    `Press ${PASTE_KEY} in the panel, choose a mode, then Copy.`,
    `Press ${PASTE_KEY} in your document.`,
  ]);
  await expect(card).toContainText('docs.google.com draws its own text');
  await expect(popup.getByPlaceholder('Paste or type text here')).toBeVisible();
});
