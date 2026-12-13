import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { CANARY, filesWith } from '../e2e/disk';
import { expect, fromExtensionPage, test } from './fixtures';
import { optionsAt, setBudget, spentToday, stopServiceWorker } from './helpers';
import { EARLIER_CLIPBOARD, FakeTray } from './tray';

/**
 * The desktop helper end to end (docs/PLAN.md task 6b.12): the extension's
 * desktop E2E build, the real bridge that Chromium starts, and a scripted
 * tray whose app, clipboard and windows are faked. MockEngine answers every
 * rewrite: nothing here reaches the network.
 */

const MODES = ['Fix only', 'Polish', 'Professional', 'Friendly', 'Concise', 'Simplify', 'Custom…'];

test('DSK-01, DSK-08, DSK-11, DSK-23: select, press the hotkey, choose Polish: the rewrite is pasted and your clipboard put back', async ({
  tray,
  connect,
  setScenario,
  mockCalls,
  serviceWorker,
}) => {
  await connect();
  await setScenario({ rewrite: { chunks: ['I have ', 'an apple.'] } });
  await tray.desktop({ selection: 'I has an apple.', document: 'Note: I has an apple. Bye.' });
  await tray.ui({ mode: 'polish' });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('pasted');
  expect(run.document).toBe('Note: I have an apple. Bye.');
  expect(run.keys).toEqual(['copy', 'paste']);
  // The menu lists the extension's modes, in its words.
  expect(run.menus).toEqual([MODES]);
  // Your clipboard is as it was, in every format (DSK-08); the helper's own writes are marked (DSK-11).
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
  const helperWrites = run.writes.filter((w) => w.by === 'helper');
  expect(helperWrites.length).toBeGreaterThan(0);
  expect(helperWrites.every((w) => w.marked)).toBe(true);
  expect(run.notices).toEqual([]);
  // The same runner as the panel's: the mock saw one rewrite, recorded as one (DSK-23).
  expect(await mockCalls()).toEqual(['rewrite']);
  const requests = await serviceWorker.evaluate(async () => {
    const usage = (await chrome.storage.local.get('nib.usage'))['nib.usage'] as
      { days?: Record<string, { requests?: number }> } | undefined;
    return Object.values(usage?.days ?? {}).reduce((sum, day) => sum + (day.requests ?? 0), 0);
  });
  expect(requests).toBe(1);
});

test('DSK-04: Cancel in the progress window stops the request in Nib and pastes nothing', async ({
  tray,
  connect,
  setScenario,
  mockCalls,
}) => {
  await connect();
  await setScenario({ delayMs: 500, rewrite: { chunks: ['I ', 'have ', 'an ', 'apple.'] } });
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish', cancelAfterMs: 250 });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('cancelled');
  expect(run.document).toBe('I has an apple.');
  expect(run.keys).toEqual(['copy']);
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
  // Nib aborted the request: nothing more is billed (RWR-03).
  await expect.poll(mockCalls).toEqual(['rewrite', 'rewrite.abort']);
});

test('DSK-04: the hotkey again while it rewrites is a cancel, never a second run', async ({
  tray,
  connect,
  setScenario,
  mockCalls,
}) => {
  await connect();
  await setScenario({ delayMs: 500, rewrite: { chunks: ['I ', 'have ', 'an ', 'apple.'] } });
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish', pressAgainAfterMs: 250 });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('cancelled');
  expect(run.menus).toHaveLength(1);
  expect(run.document).toBe('I has an apple.');
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
  await expect.poll(mockCalls).toEqual(['rewrite', 'rewrite.abort']);
});

test('DSK-07: more than 20,000 characters: says so and sends nothing', async ({
  tray,
  connect,
  mockCalls,
}) => {
  await connect();
  expect((await tray.status()).maxChars).toBe(20_000);
  await tray.desktop({ selection: 'a'.repeat(20_001) });
  await tray.ui({ mode: 'polish' });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('too-long');
  expect(run.notices).toEqual([
    {
      title: 'Too much text',
      text: '20,001 characters are selected. Nib rewrites up to 20,000 at a time: select a part.',
    },
  ]);
  expect(run.menus).toEqual([]);
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
  expect(await mockCalls()).toEqual([]);
});

test('DSK-16: the same text back: "No changes needed", nothing pasted', async ({
  tray,
  connect,
  setScenario,
}) => {
  await connect();
  await setScenario({ rewrite: { chunks: ['I have an apple.'] } });
  await tray.desktop({ selection: 'I have an apple.' });
  await tray.ui({ mode: 'fix' });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('no-change');
  expect(run.notices.map((n) => n.text)).toEqual(['No changes needed.']);
  expect(run.keys).toEqual(['copy']);
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
});

test('DSK-17: a cut-off rewrite asks first; Copy instead leaves it on the clipboard, Cancel pastes nothing', async ({
  tray,
  connect,
  setScenario,
}) => {
  await connect();
  await setScenario({ rewrite: { chunks: ['I have an apple and'], stopReason: 'max_tokens' } });

  await tray.desktop({ selection: 'I has an apple and a pear.' });
  await tray.ui({ mode: 'polish', choices: [1] });
  const copied = await tray.hotkey();
  expect(copied.dialogs).toEqual([
    {
      title: 'The rewrite was cut off',
      text: 'It may end mid-sentence. Paste it anyway, or copy it to look at it first?',
      buttons: ['Paste anyway', 'Copy instead', 'Cancel'],
    },
  ]);
  expect(copied.outcome).toBe('left-on-clipboard');
  expect(copied.document).toBe('I has an apple and a pear.');
  expect(copied.clipboard).toEqual({ text: 'I have an apple and' });

  await tray.desktop({ selection: 'I has an apple and a pear.' });
  await tray.ui({ mode: 'polish', choices: [2] });
  const cancelled = await tray.hotkey();
  expect(cancelled.outcome).toBe('cancelled');
  expect(cancelled.document).toBe('I has an apple and a pear.');
  expect(cancelled.clipboard).toEqual(EARLIER_CLIPBOARD);
});

test('DSK-18: the review finds a warning: the rewrite is pasted, then the warning shown in the panel’s words', async ({
  tray,
  connect,
  setScenario,
}) => {
  await connect();
  await setScenario({ rewrite: { chunks: ['We sold 15 apples on Monday.'] } });
  await tray.desktop({ selection: 'We sold 12 apples on Monday.' });
  await tray.ui({ mode: 'polish' });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('pasted');
  expect(run.document).toBe('We sold 15 apples on Monday.');
  expect(run.notices).toHaveLength(1);
  expect(run.notices[0]?.text).toContain('Check the facts: missing 12; new 15');
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
});

test('DSK-19: no API key: says so with Open settings, which opens Options at the key', async ({
  context,
  tray,
  connect,
  mockCalls,
}) => {
  await connect({ key: false });
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish', choices: [0] });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('failed');
  expect(run.dialogs).toEqual([
    {
      title: 'Nib',
      text: 'Add your API key to start using Nib.',
      buttons: ['Open settings', 'Close'],
    },
  ]);
  await optionsAt(context, 'key');
  expect(run.document).toBe('I has an apple.');
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
  expect(await mockCalls()).toEqual([]);
});

test('DSK-20: at the cap with the hard stop on: Open settings at Budget; nothing sent', async ({
  context,
  tray,
  connect,
  serviceWorker,
  mockCalls,
}) => {
  const options = await connect();
  await spentToday(serviceWorker, 1);
  await setBudget(options, { daily: '100', monthly: '1', hardStop: true });
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish', choices: [0] });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('failed');
  expect(run.dialogs).toEqual([
    {
      title: 'Nib',
      text: "You've reached your spending cap. Raise it in Options → Budget, or wait until it resets.",
      buttons: ['Open settings', 'Close'],
    },
  ]);
  await optionsAt(context, 'budget');
  expect(await mockCalls()).toEqual([]);
});

test('DSK-20: at the cap with the hard stop off: "Rewrite anyway?" sends the confirmation and pastes', async ({
  tray,
  connect,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const options = await connect();
  await spentToday(serviceWorker, 1);
  await setBudget(options, { daily: '100', monthly: '1', hardStop: false });
  await setScenario({ rewrite: { chunks: ['I have an apple.'] } });
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish', choices: [0] });

  const run = await tray.hotkey();

  expect(run.dialogs.map((d) => d.buttons)).toEqual([['Rewrite anyway', 'Cancel']]);
  expect(run.dialogs[0]?.text).toContain('Rewrite anyway?');
  expect(run.outcome).toBe('pasted');
  expect(run.document).toBe('I have an apple.');
  expect(await mockCalls()).toEqual(['rewrite']);
});

test('DSK-21: offline: says so; nothing sent, nothing pasted', async ({
  context,
  tray,
  connect,
  mockCalls,
}) => {
  await connect();
  await context.setOffline(true);
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish' });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('failed');
  expect(run.notices.map((n) => n.text)).toEqual([
    "You're offline. Nib will resume when your connection is back.",
  ]);
  expect(run.document).toBe('I has an apple.');
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
  expect(await mockCalls()).toEqual([]);
  await context.setOffline(false);
});

test('DSK-22: the API fails: the extension’s message for the code; nothing pasted', async ({
  tray,
  connect,
  setScenario,
}) => {
  await connect();
  await setScenario({ rewrite: { chunks: [], error: 'RATE_LIMITED' } });
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish' });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('failed');
  expect(run.notices.map((n) => n.text)).toEqual([
    'Too many requests right now. Nib will slow down; try again in a moment.',
  ]);
  expect(run.document).toBe('I has an apple.');
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
});

test('DSK-24: Custom… asks for an instruction and rewrites with it; an empty one sends nothing', async ({
  tray,
  connect,
  setScenario,
  mockCalls,
}) => {
  await connect();
  await setScenario({ rewrite: { chunks: ['Dear team, I have an apple.'] } });

  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'custom', instruction: 'Make it a letter to the team' });
  const run = await tray.hotkey();
  expect(run.asked).toEqual(['How should Nib rewrite it?']);
  expect(run.outcome).toBe('pasted');
  expect(run.document).toBe('Dear team, I have an apple.');
  expect(await mockCalls()).toEqual(['rewrite']);

  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'custom', instruction: '   ' });
  const empty = await tray.hotkey();
  expect(empty.outcome).toBe('cancelled');
  expect(empty.document).toBe('I has an apple.');
  expect(await mockCalls()).toEqual(['rewrite']);
});

test('DSK-25: no browser with Nib: says so; touches neither keys nor the clipboard', async ({
  tray,
}) => {
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish' });

  const run = await tray.hotkey();

  expect(run.outcome).toBe('no-browser');
  expect(run.keys).toEqual([]);
  expect(run.writes).toEqual([]);
  expect(run.notices.map((n) => n.text)).toEqual([
    "Open Chrome (or Firefox) with Nib, then press the hotkey again. If it's open, turn on Desktop helper in Nib's Options.",
  ]);
});

test('Options → Desktop helper says where the helper comes from: a Build run or helper/packaging, never a release (D-12)', async ({
  context,
  extensionId,
}) => {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#desktop`);
  const section = options.getByTestId('desktop');
  await expect(section).toContainText(
    'Nib Helper is a separate program for Windows and macOS: download it from a run of Nib’s Build workflow on GitHub, or build it yourself with helper/packaging.',
  );
  await expect(section).not.toContainText(/release/i);
});

test('the tray menu’s Open Nib settings opens Options at Desktop helper', async ({
  context,
  tray,
  connect,
}) => {
  const options = await connect();
  await options.close();
  expect(await tray.openSettings()).toEqual([]);
  await optionsAt(context, 'desktop');
});

test('DSK-26: the tray quits and starts again: Options says it isn’t running, then it connects by itself', async ({
  tray,
  connect,
  helperHome,
  setScenario,
}) => {
  const options = await connect();
  const state = options.getByTestId('desktop-state');
  await tray.quit();
  await expect(state).toHaveAttribute('data-state', 'not-running');

  const again = await FakeTray.start(helperHome);
  try {
    // The bridge retries every 2 to 10 s, with no click.
    await again.waitFor('ready', 20_000);
    await expect(state).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
    await setScenario({ rewrite: { chunks: ['I have an apple.'] } });
    await again.desktop({ selection: 'I has an apple.' });
    await again.ui({ mode: 'polish' });
    const run = await again.hotkey();
    expect(run.outcome).toBe('pasted');
  } finally {
    await again.quit();
  }
});

test('DSK-29: the browser closes during a rewrite: the connection was lost, nothing pasted, clipboard put back', async ({
  context,
  tray,
  connect,
  setScenario,
  mockCalls,
}) => {
  await connect();
  await setScenario({ delayMs: 2_000, rewrite: { chunks: ['I have ', 'an apple.'] } });
  await tray.desktop({ selection: 'I has an apple.' });
  await tray.ui({ mode: 'polish' });

  await tray.press();
  // The request reached the engine: the rewrite is running when the browser goes.
  await expect.poll(mockCalls).toEqual(['rewrite']);
  await context.close();
  const run = await tray.done();

  expect(run.outcome).toBe('failed');
  expect(run.notices.map((n) => n.text)).toEqual([
    'The connection to the browser was lost, so nothing was pasted.',
  ]);
  expect(run.document).toBe('I has an apple.');
  expect(run.clipboard).toEqual(EARLIER_CLIPBOARD);
  expect((await tray.status()).state).toBe('no-browser');
});

test('DSK-30: Nib’s worker is stopped: at its next wake-up it connects again by itself', async ({
  context,
  extensionId,
  tray,
  connect,
}) => {
  await connect();
  // Close Nib's pages, so nothing wakes the worker.
  for (const page of context.pages()) await page.close();
  await stopServiceWorker(context, extensionId);
  await tray.waitFor('no-browser');

  // Something wakes Nib (here, opening its options): no Check again needed.
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#desktop`);
  await tray.waitFor('ready');
  await expect(options.getByTestId('desktop-state')).toHaveAttribute('data-state', 'connected');
});

test('DSK-39: after a rewrite through the helper no text is on disk: not in Nib’s stores, not in the helper’s folder', async ({
  context,
  tray,
  connect,
  setScenario,
  serviceWorker,
  userDataDir,
  helperHome,
}) => {
  const typed = 'Quorbilex';
  const written = 'Vantrequil';
  await connect();
  // The mock's script lives in storage.local, so the rewrite streams `written`
  // in two pieces: only Nib, if it kept the text, would put it together.
  await setScenario({
    rewrite: { chunks: [written.slice(0, 4), `${written.slice(4)} has an apple.`] },
  });
  await tray.desktop({ selection: `${typed} has a apple.` });
  await tray.ui({ mode: 'polish' });
  const run = await tray.hotkey();
  expect(run.outcome).toBe('pasted');
  expect(run.document).toBe(`${written} has an apple.`);

  // The control: something Nib's background does write is found.
  await serviceWorker.evaluate((canary) => chrome.storage.local.set({ 'nib.e2e': canary }), CANARY);
  const profile = path.join(userDataDir, 'Default');
  await expect
    .poll(() => filesWith(profile, CANARY), { message: 'the scan finds storage.local on disk' })
    .toEqual([expect.stringMatching(/^Local Extension Settings/)]);

  expect(await filesWith(profile, typed), 'your text on disk').toEqual([]);
  expect(await filesWith(profile, written), "Claude's text on disk").toEqual([]);
  // The diagnostics hold kinds and counts.
  const diag = JSON.stringify(await fromExtensionPage(context, { type: 'diag.list' }));
  expect(diag).toContain('desktop.connected');
  expect(diag).not.toContain(typed);
  expect(diag).not.toContain(written);

  // The helper's folder: its socket, and its settings if Set up saved any (never text).
  const entries = await readdir(helperHome, { recursive: true, withFileTypes: true });
  for (const entry of entries.filter((e) => e.isFile())) {
    const bytes = await readFile(path.join(entry.parentPath, entry.name));
    for (const word of [typed, written]) {
      expect(bytes.includes(Buffer.from(word)), entry.name).toBe(false);
    }
  }
});
