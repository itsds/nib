import type { Page, Worker } from '@playwright/test';
import type { AdapterInfo, LiveInfo } from '../../src/content/test-hook';
import type { MockCall } from '../../src/engine/mock';
import { MAX_BATCH, MAX_REWRITE_CHARS } from '../../src/shared/constants';
import { expect, test } from '../e2e/fixtures';
import { TEH, checkCalls } from '../e2e/live-helpers';
import type { MockIssue } from '../e2e/live-helpers';
import { ENABLED, openSite, pressCommand, serveFixtures, topHook } from '../e2e/sites';
import { longTasks, mb, p95, probe, table, watchLongTasks, writeReport } from './memory';

/**
 * Stress test (docs/PLAN.md task 5.3) on the fixtures with the mock engine:
 * ten compose windows at once, a 20,000-character field and 50 paragraphs
 * pasted in one go. In each, every issue must sit on its own words, Nib's
 * input handler must stay under 2 ms at the 95th percentile while you type,
 * no long task may pass 50 ms, checks must go in batches of at most 8
 * paragraphs, and a closed field leaves nothing behind.
 *
 * `npm run test:stress` runs it and writes a report to tests/long/reports/.
 */

const issue = (
  original: string,
  fix: string,
  category: MockIssue['category'] = 'spelling',
): MockIssue => ({
  original,
  replacements: [fix],
  context_before: '',
  context_after: '',
  category,
  explanation: 'Looks like a typo.',
  confidence: 'high',
});

const TOMOROW = issue('tomorow', 'tomorrow');
const I_HAS = issue('I has', 'I have', 'grammar');

const results: { name: string; rows: (string | number)[][]; note?: string }[] = [];

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

test.afterAll(async () => {
  if (!results.length) return;
  const lines = [
    '# Stress test',
    '',
    `Run on ${new Date().toISOString()} with the E2E build (MockEngine, no API calls). PLAN task 5.3; \`tests/long/stress.spec.ts\`. Every row below passed its check, or the test failed.`,
    '',
  ];
  for (const { name, rows, note } of results) {
    lines.push(`## ${name}`, '', ...table(['Measure', 'Value', 'Limit'], rows), '');
    if (note) lines.push(note, '');
  }
  console.log(`stress report: ${await writeReport('stress', lines)}`);
});

async function find(sw: Worker, page: Page, selector: string): Promise<AdapterInfo> {
  let found: AdapterInfo | null = null;
  await expect
    .poll(async () => (found = await topHook<AdapterInfo | null>(sw, page, 'find', selector)))
    .not.toBeNull();
  return found as unknown as AdapterInfo;
}

function live(sw: Worker, page: Page, index: number): Promise<LiveInfo> {
  return topHook<LiveInfo>(sw, page, 'live', index);
}

/** Every issue sits on its own words: the text it covers now is its original. */
function misplaced(info: LiveInfo): LiveInfo['issues'] {
  return info.issues.filter((i) => i.at !== i.original);
}

async function perfOf(sw: Worker, page: Page) {
  const perf = await topHook<Record<string, number[]>>(sw, page, 'perf');
  return { input: perf.input ?? [], change: perf.change ?? [] };
}

/** Checks the mock got since `from` (its log keeps the last 200). */
async function checksSince(sw: Worker, from: number): Promise<MockCall[]> {
  return (await checkCalls(sw)).filter((call) => call.at >= from);
}

test('stress: ten compose windows at once', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(240_000);
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'gmail-like',
    [],
  );
  await setScenario({ check: { issues: [TEH, TOMOROW, I_HAS], delayMs: 200 } });
  const memory = await probe(context, page);
  await watchLongTasks(page);
  for (let i = 2; i <= 10; i += 1) await page.locator('#new-message').click();
  await expect(page.locator('section.compose')).toHaveCount(10);
  const before = await memory.sample();

  // Write in every window, one after the other, without waiting for checks.
  await topHook(serviceWorker, page, 'perf', true);
  const started = Date.now();
  for (let i = 1; i <= 10; i += 1) {
    await page.locator(`#body-${i} div`).first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(` Window ${i}: teh plan works.`, { delay: 20 });
  }
  const typed = await perfOf(serviceWorker, page);
  // Each window gets its three issues, each on its own words.
  const infos: AdapterInfo[] = [];
  for (let i = 1; i <= 10; i += 1) infos.push(await find(serviceWorker, page, `#body-${i}`));
  for (const info of infos) {
    await expect
      .poll(
        async () =>
          (await live(serviceWorker, page, info.index)).issues.map((x) => x.original).sort(),
        {
          timeout: 30_000,
          message: info.id,
        },
      )
      .toEqual(['I has', 'teh', 'tomorow']);
    expect(misplaced(await live(serviceWorker, page, info.index))).toEqual([]);
  }
  const allChecked = Date.now() - started;
  const counters = await topHook<{ live: number; adapters: number }>(
    serviceWorker,
    page,
    'counters',
  );
  expect(counters.adapters).toBe(10);

  // Accept "teh" in every window: each lands in its own window only.
  for (const [n, info] of infos.entries()) {
    expect(await topHook(serviceWorker, page, 'accept', info.index, 'teh')).toMatch(/^applied:/);
    await expect(page.locator(`#body-${n + 1}`)).toContainText(`Window ${n + 1}: the plan works.`);
  }
  for (let i = 1; i <= 10; i += 1) {
    await expect(page.locator(`#body-${i}`)).not.toContainText('teh plan');
    await expect(page.locator(`#body-${i}`)).toContainText('-- Alex, Example Corp');
  }
  const tasks = await longTasks(page);

  // Close them all: nothing is left watching, and nothing stays in memory.
  for (let i = 1; i <= 10; i += 1) await page.locator(`#compose-${i} button.close`).click();
  await page.locator('h1').click();
  await expect
    .poll(() => topHook(serviceWorker, page, 'counters'))
    .toEqual({ live: 0, watching: 0, adapters: 0, overlay: 0 });
  const after = await memory.sample();
  const retained = await topHook<number>(serviceWorker, page, 'retained');

  expect(p95(typed.input)).toBeLessThan(2);
  expect(p95(typed.change)).toBeLessThan(2);
  expect(tasks.filter((ms) => ms > 50)).toEqual([]);
  expect(retained).toBe(0);
  expect(after.heap - before.heap).toBeLessThan(5 * 1024 * 1024);
  results.push({
    name: 'Ten compose windows (gmail-like fixture)',
    rows: [
      ['Windows open at once, each with its own live field', 10, '10'],
      ['Issues found, each on its own words', 30, '3 per window'],
      [
        'Time from the first key to every window checked',
        `${(allChecked / 1000).toFixed(1)} s`,
        '',
      ],
      ['Input handler p95 while typing in turn', `${p95(typed.input).toFixed(3)} ms`, '< 2 ms'],
      ['Change handler p95', `${p95(typed.change).toFixed(3)} ms`, '< 2 ms'],
      ['Long tasks over 50 ms', tasks.filter((ms) => ms > 50).length, '0'],
      ['Accepted, one per window, each in its own window', 10, '10'],
      ['Left watching after closing all ten', '0 / 0 / 0 / 0', 'all 0'],
      ['Closed windows still in memory after GC', retained, '0'],
      ['Heap after closing, over before opening the nine', mb(after.heap - before.heap), '< 5 MB'],
    ],
  });
});

/** About `chars` characters in paragraphs of about 200, each with one "teh". */
function longText(chars: number): string {
  const sentence = 'We checked teh numbers again before the meeting, and the totals still add up. ';
  const paragraphs: string[] = [];
  let length = 0;
  for (let n = 1; length < chars; n += 1) {
    const p =
      `Part ${n}. ${sentence}${'Nothing else in this paragraph needs a change at all. '.repeat(2)}`.trim();
    paragraphs.push(p);
    length += p.length + 2;
  }
  return paragraphs.join('\n\n').slice(0, chars);
}

test('stress: a 20,000-character field, live checking and a whole-field rewrite', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(240_000);
  const text = longText(MAX_REWRITE_CHARS);
  expect(text.length).toBe(20_000);
  // 103 paragraphs, the last cut short; 102 with a "teh".
  const paragraphs = text.split('\n\n').length;
  const typos = text.split('teh').length - 1;
  const rewritten = text.replaceAll('teh', 'the');
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  // The rewrite comes back in 40 pieces, as a long answer streams.
  const chunks = Array.from({ length: 40 }, (_, i) => rewritten.slice(i * 500, (i + 1) * 500));
  await setScenario({ check: { issues: [TEH], delayMs: 100 }, rewrite: { chunks } });
  await page.evaluate((value) => {
    const area = document.createElement('textarea');
    area.id = 'big';
    area.rows = 20;
    area.cols = 80;
    area.value = value;
    document.body.prepend(area);
  }, text);
  await watchLongTasks(page);
  const from = Date.now();
  const field = page.locator('#big');
  await field.click();
  await page.keyboard.press('Control+Home');
  await topHook(serviceWorker, page, 'perf', true);
  await page.keyboard.type('Draft: ', { delay: 50 });
  const typed = await perfOf(serviceWorker, page);
  const info = await find(serviceWorker, page, '#big');
  // Every paragraph is checked, visible ones first, in batches of 8 or fewer.
  await expect
    .poll(async () => (await live(serviceWorker, page, info.index)).issues.length, {
      timeout: 60_000,
    })
    .toBe(typos);
  const checkedIn = Date.now() - from;
  expect(misplaced(await live(serviceWorker, page, info.index))).toEqual([]);
  const calls = await checksSince(serviceWorker, from);
  const largest = Math.max(...calls.map((c) => c.paragraphs ?? 0));
  expect(largest).toBeLessThanOrEqual(MAX_BATCH.paragraphs);
  // Only the underlines you can see are drawn.
  const { drawn } = await topHook<{ drawn: unknown[] }>(serviceWorker, page, 'underlines');
  expect(drawn.length).toBeGreaterThan(0);
  expect(drawn.length).toBeLessThan(30);

  // Accept far down: scroll to the end and take the last one.
  await field.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const last = (await live(serviceWorker, page, info.index)).issues.at(-1);
  expect(last?.at).toBe('teh');
  expect(await topHook(serviceWorker, page, 'accept', info.index, 'teh', typos - 1)).toMatch(
    /^applied:/,
  );
  await expect
    .poll(async () => (await live(serviceWorker, page, info.index)).issues.length)
    .toBe(typos - 1);
  const editTasks = await longTasks(page, true);

  // A whole-field rewrite of 20,007 characters is too long: Nib asks for a part.
  await pressCommand(serviceWorker, page);
  const panel = page.getByTestId('nib-panel');
  await expect(panel.getByTestId('nib-too-long')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  // Take the 7 characters out again: exactly 20,000 can be rewritten.
  await field.focus();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('Delete');
  await expect.poll(async () => (await field.inputValue()).length).toBe(20_000);
  const rewriteFrom = Date.now();
  await pressCommand(serviceWorker, page);
  await expect(panel.getByTestId('nib-too-long')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Fix only' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(panel.getByTestId('nib-status')).toHaveText('Replaced.');
  const rewriteMs = Date.now() - rewriteFrom;
  await expect(field).toHaveValue(rewritten);
  // One Ctrl+Z puts all 20,000 characters back.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await field.inputValue()).length).toBe(20_000);
  expect((await field.inputValue()).split('teh').length - 1).toBe(typos - 1);
  const rewriteTasks = await longTasks(page);

  expect(p95(typed.input)).toBeLessThan(2);
  expect(p95(typed.change)).toBeLessThan(2);
  expect(editTasks.filter((ms) => ms > 50)).toEqual([]);
  results.push({
    name: 'A 20,000-character field (textarea)',
    note: "The Replace of all 20,000 characters is one user action, measured but not limited: on this machine Chrome's own `insertText` of 20,000 characters into a textarea takes 50–80 ms without Nib, and Nib reads the field back to verify the edit (PLAN 3.6). Typing, checking and accepting stay under 50 ms.",
    rows: [
      ['Characters', '20,000', `${MAX_REWRITE_CHARS.toLocaleString('en-US')} (rewrite limit)`],
      ['Paragraphs checked', paragraphs, String(paragraphs)],
      ['Issues found, every one on its own words', typos, String(typos)],
      [
        `Time from the first key to all ${paragraphs} checked`,
        `${(checkedIn / 1000).toFixed(1)} s`,
        '',
      ],
      ['Check requests', calls.length, ''],
      ['Most paragraphs in one request', largest, `≤ ${MAX_BATCH.paragraphs}`],
      ['Underlines drawn (only those in view)', drawn.length, '< 30'],
      ['Input handler p95 while typing', `${p95(typed.input).toFixed(3)} ms`, '< 2 ms'],
      [
        'Long tasks over 50 ms while checking and accepting',
        editTasks.filter((ms) => ms > 50).length,
        '0',
      ],
      ['A whole-field rewrite of 20,007 characters', 'asks for a part', 'never truncated'],
      [
        'A whole-field rewrite of 20,000 characters, streamed in 40 pieces',
        `${(rewriteMs / 1000).toFixed(1)} s to Replace`,
        '',
      ],
      ['Ctrl+Z after Replace', 'all 20,000 characters back', 'one step'],
      [
        'Longest task during the 20,000-character Replace',
        `${Math.round(Math.max(0, ...rewriteTasks))} ms`,
        'recorded',
      ],
    ],
  });
});

/** 50 paragraphs, each with one "teh" in words of its own. */
const PASTE = Array.from(
  { length: 50 },
  (_, i) =>
    `Item ${i + 1} of the list: we saw teh report and agreed on next steps for item ${i + 1}.`,
);

const EDITORS = [
  { fixture: 'textarea', selector: '#ta', name: 'textarea' },
  { fixture: 'contenteditable', selector: '#plain', name: 'contenteditable' },
  { fixture: 'prosemirror', selector: '#pm', name: 'ProseMirror (claude.ai style)' },
  { fixture: 'quill', selector: '#quill', name: 'Quill (LinkedIn and Slack style)' },
] as const;

for (const editor of EDITORS) {
  test(`stress: pasting 50 paragraphs into ${editor.name}`, async ({
    context,
    extensionId,
    serviceWorker,
    setScenario,
  }) => {
    test.setTimeout(240_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ENABLED });
    const page = await openSite(
      { context, extensionId, serviceWorker, setScenario },
      editor.fixture,
      [],
    );
    await setScenario({ check: { issues: [TEH], delayMs: 150 } });
    const field = page.locator(editor.selector);
    await field.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.evaluate((text) => navigator.clipboard.writeText(text), PASTE.join('\n\n'));
    await watchLongTasks(page);
    await topHook(serviceWorker, page, 'perf', true);
    const from = Date.now();
    await page.keyboard.press('Control+v');
    const info = await find(serviceWorker, page, editor.selector);
    await expect
      .poll(
        async () =>
          (await topHook<{ paragraphs: string[] }>(serviceWorker, page, 'text', info.index))
            .paragraphs.length,
        {
          message: 'the paste lands as 50 paragraphs',
        },
      )
      .toBe(50);
    await expect
      .poll(async () => (await live(serviceWorker, page, info.index)).issues.length, {
        timeout: 60_000,
      })
      .toBe(50);
    const checkedIn = Date.now() - from;
    const infoNow = await live(serviceWorker, page, info.index);
    expect(misplaced(infoNow)).toEqual([]);
    const calls = await checksSince(serviceWorker, from);
    const sent = calls.reduce((sum, c) => sum + (c.paragraphs ?? 0), 0);
    const largest = Math.max(...calls.map((c) => c.paragraphs ?? 0));
    expect(largest).toBeLessThanOrEqual(MAX_BATCH.paragraphs);
    // Each paragraph is asked about once: no request storm.
    expect(sent).toBeLessThanOrEqual(55);
    // Typing after the paste stays light.
    await page.keyboard.type(' Done.', { delay: 50 });
    const perf = await perfOf(serviceWorker, page);
    const tasks = await longTasks(page);
    expect(p95(perf.input)).toBeLessThan(2);
    expect(tasks.filter((ms) => ms > 50)).toEqual([]);
    results.push({
      name: `Pasting 50 paragraphs into ${editor.name}`,
      rows: [
        ['Paragraphs after the paste', 50, '50'],
        ['Issues found, each on its own words', infoNow.issues.length, '50'],
        ['Time from Ctrl+V to all 50 checked', `${(checkedIn / 1000).toFixed(1)} s`, ''],
        ['Check requests', calls.length, ''],
        ['Paragraphs sent in all', sent, '≤ 55 (each once, plus edits)'],
        ['Most paragraphs in one request', largest, `≤ ${MAX_BATCH.paragraphs}`],
        ['Input handler p95', `${p95(perf.input).toFixed(3)} ms`, '< 2 ms'],
        ['Long tasks over 50 ms', tasks.filter((ms) => ms > 50).length, '0'],
      ],
    });
  });
}
