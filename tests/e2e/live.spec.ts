import type { Page, Worker } from '@playwright/test';
import type { AdapterInfo, LiveInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { openSite, serveFixtures, topHook } from './sites';

/**
 * Live checking in Chrome with the mock engine (tasks 3.5 onwards): issues
 * found after a pause stay on their words while you type, and answers that
 * arrive late are moved or dropped, never put on the wrong text (TIM-01,
 * TIM-02, TIM-03, TIM-15, TIM-16). The content script's E2E hook reports
 * each field's live issues with the text they cover now.
 */

type Issue = NonNullable<MockScenarioInput['check']>['issues'] extends (infer T)[] | undefined
  ? T
  : never;

const HAS: Issue = {
  original: 'has',
  replacements: ['have'],
  context_before: 'i',
  context_after: 'a apple',
  category: 'grammar',
  explanation: 'Use "have" with "I".',
  confidence: 'high',
};
const THEIR: Issue = {
  original: 'Their',
  replacements: ["They're"],
  context_before: '',
  context_after: 'going',
  category: 'grammar',
  explanation: 'Use "They\'re" here.',
  confidence: 'high',
};
const A_APPLE: Issue = {
  original: 'a apple',
  replacements: ['an apple'],
  context_before: 'has',
  context_after: '',
  category: 'grammar',
  explanation: 'Use "an" before a vowel sound.',
  confidence: 'high',
};

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

interface Live {
  page: Page;
  index: number;
  info: () => Promise<LiveInfo>;
  /** The original of each issue, after checking each covers exactly its own text. */
  shown: () => Promise<string[]>;
  checks: () => Promise<number>;
}

async function liveField(
  setup: Parameters<typeof openSite>[0],
  check: MockScenarioInput['check'],
  selector = '#ta',
): Promise<Live> {
  const { serviceWorker } = setup;
  const page = await openSite(setup, 'textarea', []);
  await setup.setScenario({ check });
  await page.locator(selector).click();
  let found: AdapterInfo | null = null;
  await expect
    .poll(async () => {
      found = await topHook<AdapterInfo | null>(serviceWorker, page, 'find', selector);
      return found !== null;
    })
    .toBe(true);
  const index = (found as unknown as AdapterInfo).index;
  const info = async () => {
    const live = await topHook<LiveInfo | null>(serviceWorker, page, 'live', index);
    if (!live) throw new Error('no live checking on this field');
    return live;
  };
  return {
    page,
    index,
    info,
    shown: async () => {
      const { issues } = await info();
      for (const issue of issues) expect(issue.at).toBe(issue.original);
      return issues.map((issue) => issue.original);
    },
    checks: () => mockChecks(serviceWorker),
  };
}

async function mockChecks(serviceWorker: Worker): Promise<number> {
  return serviceWorker.evaluate(async () => {
    const stored = (await chrome.storage.local.get('nib.mock.checks'))['nib.mock.checks'];
    return Array.isArray(stored)
      ? stored.filter((c: { method: string }) => c.method === 'check').length
      : 0;
  });
}

/** Put the caret right after the first `after` in the textarea. */
async function caretAfter(page: Page, after: string, selector = '#ta'): Promise<void> {
  await page.locator(selector).evaluate((el: HTMLTextAreaElement, word) => {
    const at = el.value.indexOf(word) + word.length;
    el.focus();
    el.setSelectionRange(at, at);
  }, after);
}

test('issues appear after a pause, each on its own words', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const live = await liveField(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [HAS, THEIR] },
  );
  await expect.poll(live.shown).toEqual(['has', 'Their']);
  expect(await live.checks()).toBe(1);
  expect((await live.info()).status).toEqual({ state: 'done' });
});

test('TIM-02: typing inside an underlined word removes that issue at once, before any re-check', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const setup = { context, extensionId, serviceWorker, setScenario };
  const live = await liveField(setup, { issues: [HAS, THEIR] });
  await expect.poll(live.shown).toEqual(['has', 'Their']);
  await caretAfter(live.page, 'The');
  await live.page.keyboard.type('x');
  expect(await live.shown()).toEqual(['has']);
  expect(await live.checks()).toBe(1);
});

test('TIM-03: typing before an issue moves it with its text', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const live = await liveField(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [HAS, THEIR] },
  );
  await expect.poll(live.shown).toEqual(['has', 'Their']);
  await caretAfter(live.page, '');
  await live.page.keyboard.type('Well, ');
  const { issues } = await live.info();
  expect(issues.map((i) => [i.original, i.at, i.start])).toEqual([
    ['has', 'has', 8],
    ['Their', 'Their', 21],
  ]);
});

test('TIM-01: you keep typing while a check is out; its answer lands on the right words or not at all', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const live = await liveField(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [HAS, THEIR, A_APPLE], delayMs: 2_000 },
  );
  // The first check is out: type before the issues and inside one of them.
  await expect.poll(live.checks).toBe(1);
  await caretAfter(live.page, '');
  await live.page.keyboard.type('So ');
  await caretAfter(live.page, 'a app');
  await live.page.keyboard.type('p');
  // The answer arrives for the old text: "has" and "Their" move, "a apple" changed and is dropped.
  await expect.poll(live.shown, { timeout: 10_000 }).toEqual(['has', 'Their']);
  await expect(live.page.locator('#ta')).toHaveValue(
    'So i has a appple. Their going to the park at 5 pm on May 3.',
  );
});

test('TIM-15: an answer for a field that is gone is dropped silently', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const live = await liveField(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [HAS], delayMs: 1_500 },
  );
  await expect.poll(live.checks).toBe(1);
  await live.page.locator('#ta').evaluate((el) => el.remove());
  await expect
    .poll(async () =>
      (await topHook<AdapterInfo[]>(serviceWorker, live.page, 'history')).map((a) => a.destroyed),
    )
    .toEqual([true]);
  await live.page.waitForTimeout(2_000);
  // Nib keeps running in the page; nothing was logged as an error (the fixture checks).
  expect(await topHook<AdapterInfo | null>(serviceWorker, live.page, 'find', '#ta')).toBeNull();
});

test('TIM-16: you accept a fix while a re-check of that paragraph is out: the accept wins', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const setup = { context, extensionId, serviceWorker, setScenario };
  const live = await liveField(setup, { issues: [HAS, THEIR] });
  await expect.poll(live.shown).toEqual(['has', 'Their']);
  // A slow re-check of the paragraph...
  await setScenario({ check: { issues: [HAS, THEIR], delayMs: 2_000 } });
  await caretAfter(live.page, 'May 3.');
  await live.page.keyboard.type(' Ok');
  await expect.poll(live.checks).toBe(2);
  // ...and while it is out, you accept "have".
  expect(await topHook(serviceWorker, live.page, 'accept', live.index, 'has')).toBe(
    'applied:insert-text',
  );
  await expect(live.page.locator('#ta')).toHaveValue(
    'i have a apple. Their going to the park at 5 pm on May 3. Ok',
  );
  expect(await live.shown()).toEqual(['Their']);
  // The late answer for the old text changes nothing; the re-check after the accept agrees.
  await expect.poll(live.checks, { timeout: 10_000 }).toBe(3);
  await expect.poll(async () => (await live.info()).status.state, { timeout: 10_000 }).toBe('done');
  expect(await live.shown()).toEqual(['Their']);
});

test('TIM-01 (fuzz): random typing while answers arrive late never puts an issue on the wrong text', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(90_000);
  const live = await liveField(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [HAS, THEIR, A_APPLE], delayMs: 700 },
  );
  // A small seeded generator: the same run every time.
  let seed = 20_260_801;
  const random = (n: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return seed % n;
  };
  const words = ['has ', 'Their ', 'a apple ', 'the ', 'x', ' ', 'park. '];
  for (let step = 0; step < 40; step += 1) {
    const value = await live.page.locator('#ta').inputValue();
    const at = random(value.length + 1);
    await live.page.locator('#ta').evaluate((el: HTMLTextAreaElement, offset) => {
      el.setSelectionRange(offset, offset);
    }, at);
    const action = random(4);
    if (action === 0) await live.page.keyboard.press('Backspace');
    else if (action === 1) await live.page.keyboard.press('Delete');
    else await live.page.keyboard.type(words[random(words.length)] as string);
    if (random(3) === 0) await live.page.waitForTimeout(400 + random(1_200));
    await live.shown();
  }
  // Settle: the last answer lands, still on the right words.
  await live.page.waitForTimeout(2_500);
  await live.shown();
  expect(await live.checks()).toBeGreaterThan(1);
});
