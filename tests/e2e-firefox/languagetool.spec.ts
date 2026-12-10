import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import type { FakeLanguageTool } from '../e2e/languagetool-server';
import { SOME_WORDY, TEH, checkCalls, underlinesIn } from '../e2e/live-helpers';
import { ENABLED, nibRunning, openFixture, serveFixtures } from '../e2e/sites';
import { type Nib, expect, test } from './fixtures';
import {
  LOOPBACK_PATTERN,
  MOCK_KEY,
  cardFor,
  enableSite,
  setEngine,
  words,
  write,
} from './helpers';

/**
 * LanguageTool and hybrid in Firefox (task 6a.8), against the fake server
 * on 127.0.0.1. Only the event page calls it, over plain http: Nib's own
 * extension-page policy leaves out the `upgrade-insecure-requests` of
 * Firefox's default (FFX-09).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function openWithLanguageTool(
  setup: {
    context: BrowserContext;
    nib: Nib;
    serviceWorker: Worker;
    languageTool: FakeLanguageTool;
  },
  engine: 'languagetool' | 'hybrid',
  key = false,
): Promise<Page> {
  if (key) await setup.nib.request({ type: 'key.set', apiKey: MOCK_KEY });
  await enableSite(setup.nib);
  await setup.nib.grant(LOOPBACK_PATTERN);
  await setEngine(setup.nib, engine, setup.languageTool.url);
  const page = await openFixture(setup.context, ENABLED, 'chat');
  await expect.poll(() => nibRunning(setup.serviceWorker, page)).toBe(true);
  return page;
}

test('FFX-09, LTE-01: with no API key, LanguageTool on http://127.0.0.1 underlines, Accept and Fix all work, Claude gets nothing', async ({
  context,
  nib,
  serviceWorker,
  languageTool,
}) => {
  const page = await openWithLanguageTool(
    { context, nib, serviceWorker, languageTool },
    'languagetool',
  );
  const drawn = await write(page, serviceWorker, '#note', 'I has a apple and teh car is red.', 3);
  expect(words(drawn)).toEqual(['has', 'a', 'teh']);
  // FFX-09: the request went out as http to the address you gave, not upgraded.
  expect(languageTool.requests.length).toBeGreaterThan(0);
  expect(languageTool.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

  const card = await cardFor(page, drawn.find((d) => d.original === 'teh') as UnderlineInfo);
  await expect(card).toContainText('Possible spelling mistake found.');
  await card.getByTestId('nib-card-fix').first().click();
  await expect(page.locator('#note')).toHaveValue('I has a apple and the car is red.');

  const badge = page.getByTestId('nib-badge');
  await badge.click();
  const list = page.getByTestId('nib-issues');
  await list.getByTestId('nib-fix-all').click();
  await expect(page.getByTestId('nib-toast')).toHaveText('Applied 2 of 2');
  await expect(page.locator('#note')).toHaveValue('I have an apple and the car is red.');
  expect(await checkCalls(serviceWorker)).toEqual([]);
  // No "!" on the toolbar for a missing key while LanguageTool checks.
  expect(await nib.background(() => chrome.action.getBadgeText({}))).toBe('');
});

test('LTE-16: hybrid takes spelling from LanguageTool and clarity from Claude (the MockEngine)', async ({
  context,
  nib,
  serviceWorker,
  languageTool,
  setScenario,
}) => {
  await setScenario({ check: { issues: [TEH, SOME_WORDY] } });
  const page = await openWithLanguageTool(
    { context, nib, serviceWorker, languageTool },
    'hybrid',
    true,
  );
  const drawn = await write(page, serviceWorker, '#note', 'I saw teh cat in order to pet it', 2);
  expect(words(drawn)).toEqual(['teh', 'in order to']);
  const card = await cardFor(page, drawn[0] as UnderlineInfo);
  await expect(card).toContainText('Possible spelling mistake found.');
  expect((await checkCalls(serviceWorker)).length).toBeGreaterThan(0);
  expect(languageTool.requests.length).toBeGreaterThan(0);
});

test('LTE-07: without access to the server the Badge says so, and nothing is sent', async ({
  context,
  nib,
  serviceWorker,
  languageTool,
}) => {
  await enableSite(nib);
  await setEngine(nib, 'languagetool', languageTool.url);
  const page = await openFixture(context, ENABLED, 'chat');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await page.locator('#note').click();
  await page.keyboard.type('I saw teh cat');
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toHaveAttribute('data-state', 'error');
  expect(languageTool.hits).toBe(0);
  expect(await underlinesIn(serviceWorker, page, 'note')).toEqual([]);
});

test('LTE-17: LanguageTool checks are counted at $0', async ({
  context,
  nib,
  serviceWorker,
  languageTool,
}) => {
  const page = await openWithLanguageTool(
    { context, nib, serviceWorker, languageTool },
    'languagetool',
  );
  await write(page, serviceWorker, '#note', 'I saw teh cat', 1);
  const status = await nib.request<{ spentTodayUsd: number; spentMonthUsd: number }>({
    type: 'budget.status',
  });
  expect(status.spentTodayUsd).toBe(0);
  expect(status.spentMonthUsd).toBe(0);
});
