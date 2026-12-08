import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  type MockIssue,
  TEH,
  checkCalls,
  storedSettings,
  typeAndWait,
  underlinesIn,
} from './live-helpers';
import { openSite, serveFixtures } from './sites';

/**
 * Your writing, live checking and models in Options (docs/PLAN.md task 4.4).
 * Every change reaches a tab that is already open (USR-06): what Nib filters
 * (types, confidence) at once from what it already knows, what shapes the
 * model's answer (English, style, effort) at the next check.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const SENTENCE = 'Remember to buy teh milk on the way home';

const MAYBE: MockIssue = {
  original: 'on the way',
  replacements: ['on my way'],
  context_before: '',
  context_after: '',
  category: 'word_choice',
  explanation: 'Sounds more natural.',
  confidence: 'medium',
};

async function optionsAt(context: BrowserContext, extensionId: string, hash: string) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#${hash}`);
  await expect(page.getByRole('heading', { name: 'Live checking' })).toBeVisible();
  return page;
}

async function typeMore(page: Page, text: string): Promise<void> {
  await page.bringToFront();
  await page.locator('#note').click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

test('USR-06: English, style profile and check effort reach the next check in an open tab', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await typeAndWait(page, '#note', SENTENCE, 'issues');
  expect((await checkCalls(serviceWorker)).at(-1)).toMatchObject({
    dialect: 'en-US',
    effort: 'low',
    styleChars: 0,
  });

  const options = await optionsAt(context, extensionId, 'writing');
  await options.getByLabel('English', { exact: true }).selectOption('en-GB');
  await expect(options.getByTestId('writing-result')).toHaveText('English variety saved.');

  await options.getByText('Examples', { exact: true }).click();
  await options.getByRole('button', { name: 'Use this' }).first().click();
  await expect(options.getByTestId('style-count')).toHaveText('65 of 1,500 characters');
  await options.getByRole('button', { name: 'Save style profile' }).click();
  await expect(options.getByTestId('writing-result')).toHaveText('Style profile saved.');
  await expect(options.getByRole('button', { name: 'Save style profile' })).toBeDisabled();

  await expect(options.getByLabel('Live check effort')).toHaveValue('low');
  await expect(options.getByLabel('Rewrite effort')).toHaveValue('medium');
  await options.getByLabel('Live check effort').selectOption('medium');
  await options.getByLabel('Rewrite effort').selectOption('high');
  await expect(options.getByTestId('models-result')).toHaveText('Effort saved.');

  const settings = await storedSettings(serviceWorker);
  expect(settings).toMatchObject({
    dialect: 'en-GB',
    styleProfile: 'Friendly but professional. Short sentences. No exclamation marks.',
    effort: { check: 'medium', rewrite: 'high' },
  });

  // The same text is asked again with the new values: the cache key holds them all.
  await typeMore(page, ' today');
  await expect
    .poll(async () => (await checkCalls(serviceWorker)).at(-1))
    .toMatchObject({ dialect: 'en-GB', effort: 'medium', styleChars: 65 });
});

test('USR-02, USR-06: a type turned off and on in Options hides and brings back its underlines without a new check', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await typeAndWait(page, '#note', SENTENCE, 'issues');
  const calls = (await checkCalls(serviceWorker)).length;

  const options = await optionsAt(context, extensionId, 'checking');
  const spelling = options.getByRole('checkbox', { name: /^Spelling/ });
  await expect(spelling).toBeChecked();
  await spelling.uncheck();
  await expect(options.getByTestId('checking-result')).toHaveText('Spelling off.');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);

  // A type turned off from a card (USR-02) is turned back on here.
  await spelling.check();
  await expect(options.getByTestId('checking-result')).toHaveText('Spelling on.');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(1);
  // Answered from Nib's cache: filters cost nothing.
  expect(await checkCalls(serviceWorker)).toHaveLength(calls);
  expect((await storedSettings(serviceWorker)).categories).toMatchObject({ spelling: true });
});

test('USR-06: "Also likely mistakes" shows likely mistakes at once', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH, MAYBE] } });
  await typeAndWait(page, '#note', SENTENCE, 'issues');
  expect((await underlinesIn(serviceWorker, page, 'note')).map((u) => u.original)).toEqual(['teh']);

  const options = await optionsAt(context, extensionId, 'checking');
  await options.getByRole('radio', { name: /^Also likely mistakes/ }).check();
  await expect
    .poll(async () => (await underlinesIn(serviceWorker, page, 'note')).map((u) => u.original))
    .toEqual(['teh', 'on the way']);
  await options.getByRole('radio', { name: 'Only clear mistakes (recommended)' }).check();
  await expect
    .poll(async () => (await underlinesIn(serviceWorker, page, 'note')).map((u) => u.original))
    .toEqual(['teh']);
  expect((await storedSettings(serviceWorker)).minConfidence).toBe('high');
});

test('USR-06: the pause before a check and the badge switch apply to an open tab', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await typeAndWait(page, '#note', SENTENCE, 'issues');

  const options = await optionsAt(context, extensionId, 'checking');
  const pause = options.getByLabel('Check after you pause for (milliseconds)');
  await expect(pause).toHaveValue('800');
  await pause.fill('50');
  await expect(options.getByText('From 400 to 2,000.', { exact: false })).toHaveClass('error');
  await expect(options.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await pause.fill('2000');
  await options.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(options.getByTestId('checking-result')).toHaveText('Pause length saved.');
  await expect
    .poll(
      async () => ((await storedSettings(serviceWorker)).ui as { debounceMs: number }).debounceMs,
    )
    .toBe(2000);

  // Nib waits the new pause: nothing is sent a second after the last key.
  await page.waitForTimeout(300);
  const before = (await checkCalls(serviceWorker)).length;
  await typeMore(page, ' now');
  await page.waitForTimeout(1_000);
  expect(await checkCalls(serviceWorker)).toHaveLength(before);
  await expect.poll(async () => (await checkCalls(serviceWorker)).length).toBe(before + 1);

  await options.getByRole('checkbox', { name: 'Show the Nib badge in text boxes' }).uncheck();
  await expect(options.getByTestId('checking-result')).toHaveText('The Nib badge is hidden.');
  await expect(page.getByTestId('nib-badge')).toHaveCount(0);
  // Underlines stay: only the badge goes.
  expect(await underlinesIn(serviceWorker, page, 'note')).toHaveLength(1);
});
