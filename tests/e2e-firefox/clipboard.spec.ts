import type { ConsoleMessage, Page } from '@playwright/test';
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
} from '../e2e/canvas';
import { CANARY } from '../e2e/disk';
import { nibRunning, pressCommand } from '../e2e/sites';
import { filesWith } from './disk';
import { type Nib, UUID, expect, test } from './fixtures';
import { MOCK_KEY } from './helpers';

/**
 * Phase 6d in Firefox (task 6d.9): the clipboard workflow on the canvas-editor
 * fixture at a Google Docs address, with MockEngine. Copy in the document,
 * the hotkey, paste into Nib's panel, a mode, Copy, paste back; the hotkey
 * twice; nothing sent before a mode; nothing on disk.
 *
 * `nib.grant` stands in for the one-time `activeTab` grant Firefox gives
 * when you press the hotkey; it doesn't turn the site on.
 */

const REWRITE = 'I have an apple. The meeting is tomorrow.';
const CHUNKS = ['I have an apple. ', 'The meeting is tomorrow.'];
const PASTE_KEY = process.platform === 'darwin' ? 'Cmd+V' : 'Ctrl+V';

async function openDoc(
  context: Parameters<typeof serveCanvasEditor>[0],
  nib: Nib,
  setScenario: (scenario: MockScenarioInput) => Promise<void>,
  scenario: MockScenarioInput = { rewrite: { chunks: CHUNKS } },
): Promise<Page> {
  await serveCanvasEditor(context);
  await setScenario(scenario);
  await nib.request({ type: 'key.set', apiKey: MOCK_KEY });
  await nib.grant(`${DOCS}/*`);
  const page = await context.newPage();
  await page.goto(DOC_URL);
  await expect(page.locator('#model')).toHaveText(DOC_TEXT);
  return page;
}

test('CLP-01, CLP-03, CLP-06, CLP-10: in Firefox, copy in Google Docs, the hotkey, paste, Polish, Copy, paste back', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc(context, nib, setScenario);
  await copyAll(page);
  expect(await nibRunning(serviceWorker, page)).toBe(false);

  expect(await pressCommand(serviceWorker, page)).toBe('injected');
  const panel = page.getByTestId('nib-panel');
  await expect(panel).toHaveAttribute('data-scope', 'clipboard');
  const box = panel.getByRole('textbox', { name: 'Text to rewrite' });
  await expect(box).toBeFocused();

  await page.keyboard.press('ControlOrMeta+V');
  await expect(box).toHaveValue(DOC_TEXT);
  await expect(panel.getByTestId('nib-step')).toHaveText('Choose how to rewrite it.');
  expect(await mockCalls()).toEqual([]);

  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done');
  await expect(panel.getByTestId('nib-output')).toHaveText(REWRITE);

  await panel.getByRole('button', { name: 'Copy' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId('nib-toast')).toHaveText(
    `Copied. Press ${PASTE_KEY} in your document.`,
  );
  expect(await focusedId(page)).toBe('input-frame');
  expect(await docState(page)).toMatchObject({ start: '0', end: String(DOC_TEXT.length) });

  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('#model')).toHaveText(REWRITE);
  expect(await pageEvents(page)).toEqual(NO_PAGE_EVENTS);
  expect(await mockCalls()).toEqual(['rewrite']);
});

test('CLP-08, USR-07: in Firefox, the hotkey again closes the panel; once more opens a fresh, empty one', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openDoc(context, nib, setScenario);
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
  await expect(box).toHaveValue('');
  expect(await mockCalls()).toEqual([]);
  expect(await docText(page)).toBe(DOC_TEXT);
});

test('CLP-09, PRV-04: in Firefox, the text you paste and the rewrite never reach the profile or a log', async ({
  context,
  nib,
  profile,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(90_000);
  const lines: string[] = [];
  context.on('console', (message: ConsoleMessage) => lines.push(message.text()));

  // Words found nowhere else; the rewrite streams its word in two pieces.
  const pasted = 'Quorvexil';
  const written = 'Thandrimoss';
  const page = await openDoc(context, nib, setScenario, {
    rewrite: { chunks: [written.slice(0, 5), `${written.slice(5)} has the plan.`] },
  });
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
  await nib.background((canary: string) => chrome.storage.local.set({ 'nib.e2e': canary }), CANARY);
  const origin = `storage/default/moz-extension+++${UUID}`;
  await expect
    .poll(() => filesWith(profile, CANARY), {
      message: 'the scan finds storage.local on disk',
      timeout: 15_000,
    })
    .toContainEqual(
      expect.stringMatching(
        new RegExp(`^(${origin.replace(/[+^]/g, '\\$&')}|browser-extension-data/)`),
      ),
    );

  expect(await filesWith(profile, pasted), 'the pasted text on disk').toEqual([]);
  expect(await filesWith(profile, written), 'the rewrite on disk').toEqual([]);
  const diag = JSON.stringify(await nib.request({ type: 'diag.list' }));
  expect(diag).not.toContain(pasted);
  expect(diag).not.toContain(written);
  expect(lines.filter((line) => line.includes(pasted) || line.includes(written))).toEqual([]);
});
