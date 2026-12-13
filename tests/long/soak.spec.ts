import type { ConsoleMessage, Page, Worker } from '@playwright/test';
import path from 'node:path';
import type { UnderlineInfo } from '../../src/content/test-hook';
import { expect, test } from '../e2e/fixtures';
import type { MockIssue } from '../e2e/live-helpers';
import { ENABLED, openFixture, openSite, pressCommand, serveFixtures, topHook } from '../e2e/sites';
import {
  MB,
  type PageSample,
  type WorkerSample,
  kb,
  mb,
  p95,
  probe,
  table,
  workerSample,
  writeReport,
} from './memory';

/**
 * Soak test (docs/PLAN.md task 5.2): hours of simulated writing on the
 * fixtures with the mock engine, in two tabs that stay open the whole time,
 * as a Gmail tab and a chat tab do.
 *
 * - Gmail-like tab: each round opens a compose window, types a sentence,
 *   waits for the underlines, then takes one of four turns: Accept from a
 *   hover card, Accept then Ctrl+Z, Dismiss, a whole-message rewrite with
 *   Replace, or Fix all from the Badge's panel. Then it closes the window.
 * - Chat tab: types a message, waits for its underline and sends it with
 *   Enter; every tenth round first changes the route and back.
 *
 * Every few minutes, with no compose window open, it samples each page's
 * heap after garbage collection, the renderer's DOM nodes and listeners,
 * Nib's own counters (live fields, observers, adapters, underlines) and the
 * service worker's heap and storage. Pass: each sample stays within 5 MB of
 * the first one taken after the warm-up, nothing is left watching a closed
 * window, the chat tab's counters don't change, and no extension page or the
 * service worker logs an error.
 *
 * `npm run test:soak` runs it for 4 hours (`SOAK_MINUTES`, default 240) and
 * writes a report to tests/long/reports/, again at every sample, so a run that
 * is stopped keeps what it measured. It is not part of `npm run test:e2e`.
 */

const MINUTES = Number(process.env.SOAK_MINUTES ?? 240);
const SAMPLE_MINUTES = Number(
  process.env.SOAK_SAMPLE_MINUTES ?? Math.max(1, Math.min(10, Math.round(MINUTES / 6))),
);
/** Milliseconds between keys: 150 ms is about 80 words a minute. */
const KEY_DELAY = Number(process.env.SOAK_KEY_DELAY ?? 150);
/** A folder for a heap snapshot of the Gmail-like tab at every sample: compare two in DevTools. */
const SNAPSHOT_DIR = process.env.SOAK_SNAPSHOT_DIR;
const WARM_UP_ROUNDS = 3;
const LIMIT = 5 * MB;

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

/** The compose window's text has "tomorow" and "I has"; the rounds type "teh". */
const ISSUES = [
  issue('teh', 'the'),
  issue('tomorow', 'tomorrow'),
  issue('I has', 'I have', 'grammar'),
];
const REWRITE = ['Hi Sam, can we meet tomorrow at 3 pm? ', 'I have the agenda ready.'];

interface Round {
  minute: number;
  rounds: number;
  gmail: PageSample;
  chat: PageSample;
  worker: WorkerSample;
  counters: Counters;
  chatCounters: Counters;
  /** Destroyed adapters still in memory after garbage collection, per tab. */
  retained: { gmail: number; chat: number };
  /** p95 of Nib's input and change handlers since the last sample, in ms (budget 2 ms). */
  p95: number;
  /** Errors logged so far, in any tab or the service worker. */
  errors: number;
}

interface Counters {
  live: number;
  watching: number;
  adapters: number;
  overlay: number;
}

const ZERO: Counters = { live: 0, watching: 0, adapters: 0, overlay: 0 };

function same(a: Counters, b: Counters): boolean {
  return (
    a.live === b.live &&
    a.watching === b.watching &&
    a.adapters === b.adapters &&
    a.overlay === b.overlay
  );
}

async function drawnIn(sw: Worker, page: Page, field: string): Promise<UnderlineInfo[]> {
  const { drawn } = await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines');
  return drawn.filter((d) => d.field === field);
}

async function hoverCard(page: Page, underline: UnderlineInfo): Promise<void> {
  const { box } = underline;
  await page.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  await expect(page.getByTestId('nib-card')).toBeVisible();
}

async function leaveCard(page: Page): Promise<void> {
  await page.mouse.move(1, 1);
  await expect(page.getByTestId('nib-card')).toHaveCount(0);
}

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

test(`soak: ${MINUTES} minutes of writing in a Gmail-like tab and a chat tab`, async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout((MINUTES + 15) * 60_000);
  // Errors from the pages, Nib's content scripts and the service worker.
  const errors: string[] = [];
  const noteError = (where: string) => (message: ConsoleMessage) => {
    if (message.type() === 'error') errors.push(`${where}: ${message.text().slice(0, 300)}`);
  };
  context.on('console', noteError('page'));
  serviceWorker.on('console', noteError('service worker'));
  context.on('weberror', (error) => errors.push(`page: ${error.error().message.slice(0, 300)}`));
  const gmail = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'gmail-like',
    [],
  );
  await setScenario({ check: { issues: ISSUES, delayMs: 150 }, rewrite: { chunks: REWRITE } });
  const chat = await openFixture(context, ENABLED, 'chat');
  const gmailProbe = await probe(context, gmail);
  const chatProbe = await probe(context, chat);
  // The window the fixture opens on load: the rounds open their own.
  await gmail.locator('#compose-1 button.close').click();

  const tally = {
    accepted: 0,
    undone: 0,
    dismissed: 0,
    rewritten: 0,
    fixedAll: 0,
    sent: 0,
    keys: 0,
  };
  let opened = 1;

  async function emailRound(n: number): Promise<void> {
    await gmail.bringToFront();
    await gmail.locator('#new-message').click();
    opened += 1;
    const id = `body-${opened}`;
    const body = gmail.locator(`#${id}`);
    await body.locator('div').first().click();
    await gmail.keyboard.press('End');
    // A different sentence each round, so a dismissal never carries over.
    const sentence = ` Round ${n}: teh room is booked.`;
    await gmail.keyboard.type(sentence, { delay: KEY_DELAY });
    tally.keys += sentence.length;
    await expect
      .poll(async () => (await drawnIn(serviceWorker, gmail, id)).map((d) => d.original).sort(), {
        timeout: 10_000,
        message: `round ${n}`,
      })
      .toEqual(['I has', 'teh', 'tomorow']);
    const teh = (await drawnIn(serviceWorker, gmail, id)).find((d) => d.original === 'teh');
    if (!teh) throw new Error('no underline on "teh"');

    switch (n % 4) {
      case 0: {
        await hoverCard(gmail, teh);
        await gmail.getByTestId('nib-card-fix').first().click();
        await expect(body).toContainText(`Round ${n}: the room`);
        tally.accepted += 1;
        await leaveCard(gmail);
        break;
      }
      case 1: {
        await hoverCard(gmail, teh);
        await gmail.getByTestId('nib-card-fix').first().click();
        await expect(body).toContainText(`Round ${n}: the room`);
        await leaveCard(gmail);
        await gmail.keyboard.press('Control+z');
        await expect(body).toContainText(`Round ${n}: teh room`);
        tally.accepted += 1;
        tally.undone += 1;
        // The dismissal: "teh" after "Round n:" is a new place each round. A
        // dismissal holds for the words around it (task 3.10), so "tomorow",
        // in the same words every round, would stay dismissed from now on.
        await expect
          .poll(async () =>
            (await drawnIn(serviceWorker, gmail, id)).some((d) => d.original === 'teh'),
          )
          .toBe(true);
        const again = (await drawnIn(serviceWorker, gmail, id)).find((d) => d.original === 'teh');
        if (!again) throw new Error('no underline on "teh" after Ctrl+Z');
        await hoverCard(gmail, again);
        await gmail.getByTestId('nib-card-dismiss').click();
        await expect
          .poll(async () =>
            (await drawnIn(serviceWorker, gmail, id)).some((d) => d.original === 'teh'),
          )
          .toBe(false);
        tally.dismissed += 1;
        await leaveCard(gmail);
        break;
      }
      case 2: {
        await pressCommand(serviceWorker, gmail);
        const panel = gmail.getByTestId('nib-panel');
        await panel.getByRole('button', { name: 'Polish' }).click();
        await expect(panel).toHaveAttribute('data-phase', 'done');
        await panel.getByRole('button', { name: 'Replace', exact: true }).click();
        await expect(panel.getByTestId('nib-status')).toHaveText('Replaced.');
        // Replace puts focus back in the text (Ctrl+Z works); the panel stays
        // open for "Back to original" until it is closed.
        await panel.getByRole('button', { name: 'Close' }).click();
        await expect(panel).toHaveCount(0);
        await expect(body).toContainText('I have the agenda ready.');
        // The signature and the quoted reply are never rewritten (TXT-13).
        await expect(body.locator('.gmail_signature')).toHaveText('-- Alex, Example Corp');
        tally.rewritten += 1;
        break;
      }
      default: {
        await gmail.getByTestId('nib-badge').click();
        const panel = gmail.getByTestId('nib-panel');
        await panel.getByTestId('nib-fix-all').click();
        await expect(body).toContainText(`Round ${n}: the room`);
        await expect(body).toContainText('tomorrow at 3');
        await expect(body).toContainText('I have the the agenda');
        await gmail.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        tally.fixedAll += 1;
      }
    }
    await gmail.locator(`#compose-${opened} button.close`).click();
    await expect(body).toHaveCount(0);
  }

  async function chatRound(n: number): Promise<void> {
    await chat.bringToFront();
    const composer = chat.locator('#composer');
    // Every tenth round goes to another channel and back first. The composer
    // is hidden meanwhile, so its live session ends, and the next one starts
    // when it is focused: done before typing, every sample finds one.
    if (n % 10 === 9) {
      await chat.locator('#to-random').click();
      await chat.locator('#to-general').click();
      await expect(composer).toBeVisible();
    }
    await composer.click();
    const message = `message ${n} has teh typo`;
    await chat.keyboard.type(message, { delay: KEY_DELAY });
    tally.keys += message.length;
    await expect
      .poll(async () => (await drawnIn(serviceWorker, chat, 'composer')).length, {
        timeout: 10_000,
      })
      .toBe(1);
    await chat.keyboard.press('Enter');
    await expect(composer).toHaveValue('');
    await expect.poll(async () => (await drawnIn(serviceWorker, chat, 'composer')).length).toBe(0);
    tally.sent += 1;
    // The chat app's own history is the page's memory, not Nib's: keep it short.
    if (n % 20 === 19)
      await chat.evaluate(() => document.getElementById('sent')?.replaceChildren());
  }

  async function counters(page: Page): Promise<Counters> {
    return topHook<Counters>(serviceWorker, page, 'counters');
  }

  async function checkpoint(rounds: number, started: number): Promise<Round> {
    // Nothing focused: the Badge goes, and no compose window is open.
    await gmail.bringToFront();
    await gmail.locator('h1').click();
    await expect.poll(() => counters(gmail)).toEqual(ZERO);
    await chat.bringToFront();
    await chat.locator('h1').first().click();
    // The E2E build times every handler call; read the timings and start over,
    // so the list itself doesn't grow the heap we measure.
    const timings = [gmail, chat].map((page) =>
      topHook<Record<string, number[]>>(serviceWorker, page, 'perf', true),
    );
    const handlerMs = (await Promise.all(timings)).flatMap((perf) => [
      ...(perf.input ?? []),
      ...(perf.change ?? []),
    ]);
    const gmailSample = await gmailProbe.sample();
    if (SNAPSHOT_DIR) {
      await gmailProbe.snapshot(path.join(SNAPSHOT_DIR, `gmail-${rounds}.heapsnapshot`));
    }
    const chatSample = await chatProbe.sample();
    return {
      minute: (Date.now() - started) / 60_000,
      rounds,
      gmail: gmailSample,
      chat: chatSample,
      worker: await workerSample(context, gmail, serviceWorker),
      counters: await counters(gmail),
      chatCounters: await counters(chat),
      // Read right after the garbage collections the samples forced.
      retained: {
        gmail: await topHook<number>(serviceWorker, gmail, 'retained'),
        chat: await topHook<number>(serviceWorker, chat, 'retained'),
      },
      p95: p95(handlerMs),
      errors: errors.length,
    };
  }

  /** A sample within limits: the run goes on. One outside them ends it early, with a report. */
  function healthy(s: Round, base: Round): boolean {
    return (
      s.gmail.heap - base.gmail.heap < LIMIT &&
      s.chat.heap - base.chat.heap < LIMIT &&
      s.worker.heap - base.worker.heap < LIMIT &&
      same(s.counters, ZERO) &&
      same(s.chatCounters, base.chatCounters) &&
      s.retained.gmail + s.retained.chat === 0 &&
      s.errors === 0
    );
  }

  const started = Date.now();
  const samples: Round[] = [];
  let n = 0;

  /** The report, written at every sample and at the end: a stopped run keeps the last one. */
  async function report(done: boolean) {
    const base = samples[0] as Round;
    const growth = (s: Round) => ({
      gmail: s.gmail.heap - base.gmail.heap,
      chat: s.chat.heap - base.chat.heap,
      worker: s.worker.heap - base.worker.heap,
    });
    const worst = samples.reduce(
      (w, s) => {
        const g = growth(s);
        return {
          gmail: Math.max(w.gmail, g.gmail),
          chat: Math.max(w.chat, g.chat),
          worker: Math.max(w.worker, g.worker),
        };
      },
      { gmail: 0, chat: 0, worker: 0 },
    );
    const last = samples.at(-1) as Round;
    const leftOver = samples.filter((s) => !same(s.counters, ZERO));
    const chatDrift = samples.filter((s) => !same(s.chatCounters, base.chatCounters));
    const retained = samples.filter((s) => s.retained.gmail + s.retained.chat > 0);
    const pass =
      worst.gmail < LIMIT &&
      worst.chat < LIMIT &&
      worst.worker < LIMIT &&
      leftOver.length === 0 &&
      chatDrift.length === 0 &&
      retained.length === 0 &&
      errors.length === 0;

    const status = done
      ? `**Result: ${pass ? 'pass' : 'FAIL'}.**`
      : `**In progress: ${last.minute.toFixed(0)} of ${MINUTES} minutes so far, result not final.** The report is written again at every sample, so a run that was stopped leaves the last one.`;
    const file = await writeReport(
      `soak-${MINUTES}min`,
      [
        `# Soak test, ${MINUTES} minutes`,
        '',
        `Run on ${new Date(started).toISOString()} to ${new Date().toISOString()} with the E2E build (MockEngine, no API calls). PLAN task 5.2; \`tests/long/soak.spec.ts\`.`,
        '',
        `${status} Worst heap growth over the first sample after warm-up: Gmail-like tab ${mb(worst.gmail)}, chat tab ${mb(worst.chat)}, service worker ${mb(worst.worker)} (limit 5 MB each). Compose-window counters left over: ${leftOver.length}. Chat counters that drifted: ${chatDrift.length}. Samples with a closed field still in memory: ${retained.length}. Errors logged: ${errors.length}.`,
        ...(errors.length > 0
          ? ['', 'Errors:', '', ...errors.slice(0, 20).map((e) => `- ${e}`)]
          : []),
        '',
        `Rounds: ${n} (email and chat each). Keys typed: ${tally.keys}. Accepted from a card: ${tally.accepted} (${tally.undone} undone with Ctrl+Z). Dismissed: ${tally.dismissed}. Rewritten with Replace: ${tally.rewritten}. Fix all: ${tally.fixedAll}. Messages sent: ${tally.sent}. Compose windows opened and closed: ${opened}.`,
        '',
        ...table(
          [
            'Minute',
            'Rounds',
            'Gmail heap',
            'Chat heap',
            'Worker heap',
            'DOM nodes',
            'Listeners',
            'storage.local',
            'storage.session',
            'Gmail counters',
            'Chat counters',
            'Retained',
            'Handler p95',
          ],
          samples.map((s) => [
            s.minute.toFixed(1),
            s.rounds,
            mb(s.gmail.heap),
            mb(s.chat.heap),
            mb(s.worker.heap),
            s.gmail.nodes,
            s.gmail.listeners,
            kb(s.worker.local),
            kb(s.worker.session),
            `${s.counters.live}/${s.counters.watching}/${s.counters.adapters}/${s.counters.overlay}`,
            `${s.chatCounters.live}/${s.chatCounters.watching}/${s.chatCounters.adapters}/${s.chatCounters.overlay}`,
            `${s.retained.gmail}/${s.retained.chat}`,
            `${s.p95.toFixed(2)} ms`,
          ]),
        ),
        '',
        "Counters are live fields / observers and listeners still watching / adapters / underlines. Retained is the destroyed adapters (closed fields) still in memory after garbage collection, Gmail-like / chat. DOM nodes and listeners are for the whole renderer of the Gmail-like tab, after garbage collection. Handler p95 is Nib's input and change handlers in both tabs since the sample before (budget 2 ms).",
        '',
        `Settings: SOAK_MINUTES=${MINUTES}, SOAK_SAMPLE_MINUTES=${SAMPLE_MINUTES}, SOAK_KEY_DELAY=${KEY_DELAY} ms; mock check delay 150 ms.`,
      ],
      new Date(started),
    );
    return { file, worst, last, base, growth };
  }

  for (; n < WARM_UP_ROUNDS; n += 1) {
    await emailRound(n);
    await chatRound(n);
  }
  samples.push(await checkpoint(n, started));
  await report(false);
  const end = started + MINUTES * 60_000;
  let next = Date.now() + SAMPLE_MINUTES * 60_000;
  while (Date.now() < end) {
    await emailRound(n);
    await chatRound(n);
    n += 1;
    // A writer's pause between messages.
    await gmail.waitForTimeout(2_000);
    if (Date.now() >= next || Date.now() >= end) {
      const s = await checkpoint(n, started);
      samples.push(s);
      if (!healthy(s, samples[0] as Round)) break;
      await report(false);
      next = Date.now() + SAMPLE_MINUTES * 60_000;
    }
  }

  const { file: reportFile, worst, last, base, growth } = await report(true);
  console.log(`soak report: ${reportFile}`);
  console.log(
    `soak: ${n} rounds; worst growth gmail ${mb(worst.gmail)}, chat ${mb(worst.chat)}, worker ${mb(worst.worker)}; last storage ${kb(last.worker.local)} local, ${kb(last.worker.session)} session`,
  );

  for (const s of samples) {
    const g = growth(s);
    expect(g.gmail, `Gmail-like heap growth at minute ${s.minute.toFixed(1)}`).toBeLessThan(LIMIT);
    expect(g.chat, `chat heap growth at minute ${s.minute.toFixed(1)}`).toBeLessThan(LIMIT);
    expect(g.worker, `service worker heap growth at minute ${s.minute.toFixed(1)}`).toBeLessThan(
      LIMIT,
    );
    expect(s.counters, 'nothing left watching closed compose windows').toEqual(ZERO);
    expect(s.chatCounters, 'the chat tab keeps the same fields and observers').toEqual(
      base.chatCounters,
    );
    expect(s.retained, 'no closed field kept in memory').toEqual({ gmail: 0, chat: 0 });
  }
  expect(errors, 'no error logged in a tab or the service worker').toEqual([]);
});
