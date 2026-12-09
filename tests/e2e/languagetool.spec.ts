import type { Locator, Page, Worker } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import { CANARY, filesWith, profilePath } from './disk';
import { expect, test } from './fixtures';
import {
  LOOPBACK_PATTERN,
  engineSection,
  hasServerAccess,
  openWithLanguageTool,
  sentTexts,
  setEngine,
} from './languagetool-helpers';
import { SOME_WORDY, TEH, checkCalls, storedSettings, underlinesIn } from './live-helpers';
import { optionsAt } from './helpers';
import { fromExtensionPage, preapprove, serveFixtures } from './sites';

/**
 * LanguageTool as the live-check engine (Phase 6c, task 6c.8), against the
 * fake server the fixtures start (./languagetool-server.ts): recorded
 * LanguageTool replies, no Docker, no network. The MockEngine stands in for
 * Claude: in hybrid it is Claude's half, and everywhere else it must get no
 * check at all.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** Type `text` at the end of `selector` and wait for `count` underlines there. */
async function write(
  page: Page,
  serviceWorker: Worker,
  selector: string,
  text: string,
  count: number,
): Promise<UnderlineInfo[]> {
  await page.locator(selector).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
  const field = selector.replace(/^#/, '');
  await expect
    .poll(async () => (await underlinesIn(serviceWorker, page, field)).length)
    .toBe(count);
  return underlinesIn(serviceWorker, page, field);
}

/** Hover an underline and return its card. */
async function cardFor(page: Page, info: UnderlineInfo): Promise<Locator> {
  const { box } = info;
  await page.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  const card = page.getByTestId('nib-card');
  await expect(card).toBeVisible();
  return card;
}

const words = (drawn: UnderlineInfo[]) => drawn.map((d) => d.original);

/** The toolbar icon's badge text. */
function toolbarBadge(serviceWorker: Worker): Promise<string> {
  return serviceWorker.evaluate(() => chrome.action.getBadgeText({}));
}

/** Mock engine checks so far: Claude's. */
async function claudeChecks(serviceWorker: Worker): Promise<number> {
  return (await checkCalls(serviceWorker)).length;
}

test('LTE-01: with no API key, LanguageTool underlines, its cards Accept and Fix all work, and Claude gets nothing', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
}) => {
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
  );
  const drawn = await write(page, serviceWorker, '#note', 'I has a apple and teh car is red.', 3);
  expect(words(drawn)).toEqual(['has', 'a', 'teh']);
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toHaveAttribute('data-state', 'issues');
  await expect(badge).toHaveText('3');
  // No "!" for a missing key, on the Badge or the toolbar.
  expect(await toolbarBadge(serviceWorker)).toBe('');

  // A card shows LanguageTool's message; Accept fixes the word.
  const card = await cardFor(page, drawn.find((d) => d.original === 'teh') as UnderlineInfo);
  await expect(card).toHaveAttribute('aria-label', 'Spelling suggestion');
  await expect(card).toContainText('Possible spelling mistake found.');
  await card.getByTestId('nib-card-fix').first().click();
  await expect(page.locator('#note')).toHaveValue('I has a apple and the car is red.');
  await expect
    .poll(async () => words(await underlinesIn(serviceWorker, page, 'note')))
    .toEqual(['has', 'a']);

  // Fix all takes the rest.
  await badge.click();
  const list = page.getByTestId('nib-issues');
  await expect(list.getByTestId('nib-fix-all')).toHaveText('Fix all (2)');
  await list.getByTestId('nib-fix-all').click();
  await expect(page.getByTestId('nib-toast')).toHaveText('Applied 2 of 2');
  await expect(page.locator('#note')).toHaveValue('I have an apple and the car is red.');
  await expect(badge).toHaveAttribute('data-state', 'ok');

  expect(await claudeChecks(serviceWorker)).toBe(0);
  expect(languageTool.requests.length).toBeGreaterThan(0);
  // LTE-01: the rewrite panel says plainly that rewrites need a key.
  await badge.click();
  await expect(page.getByTestId('nib-needs-key')).toContainText(
    'Rewrites use Claude and need your API key.',
  );
});

test('LTE-10, LTE-11, USR-02, USR-03: the dialect, casual mode, Dismiss and the dictionary work with LanguageTool', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
}) => {
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
  );
  // American English: a British spelling is flagged; the site is neutral, so is a lowercase "i".
  let drawn = await write(page, serviceWorker, '#note', 'i think teh colour is fine', 3);
  expect(words(drawn)).toEqual(['i', 'teh', 'colour']);

  // Dismiss: the suggestion goes, and stays gone when the field is checked again.
  const card = await cardFor(page, drawn.find((d) => d.original === 'teh') as UnderlineInfo);
  await card.getByTestId('nib-card-dismiss').click();
  drawn = await write(page, serviceWorker, '#note', ' today', 2);
  expect(words(drawn)).toEqual(['i', 'colour']);

  // The dictionary: "colour" is yours now.
  const options = await engineSection(context, extensionId);
  await options.goto(`chrome-extension://${extensionId}/options.html#dictionary`);
  await options.getByLabel('Add a word or short phrase').fill('colour');
  await options.getByRole('button', { name: 'Add word' }).click();
  await expect
    .poll(async () => words(await underlinesIn(serviceWorker, page, 'note')))
    .toEqual(['i']);
  await options.close();

  // British English and a casual site: neither the spelling nor the lowercase "i".
  await serviceWorker.evaluate(async () => {
    const key = 'nib.settings';
    const s = (await chrome.storage.local.get(key))[key] as {
      dialect: string;
      dictionary: string[];
      sites: Record<string, { live: boolean; formality: string }>;
    };
    s.dialect = 'en-GB';
    s.dictionary = [];
    for (const site of Object.values(s.sites)) site.formality = 'casual';
    await chrome.storage.local.set({ [key]: s });
  });
  await page.goto(page.url());
  // Other words around "teh": the one dismissed above stays dismissed (USR-02).
  drawn = await write(page, serviceWorker, '#note', 'i saw teh colour today', 1);
  expect(words(drawn)).toEqual(['teh']);
  const last = languageTool.requests.at(-1);
  expect(last?.language).toBe('en-GB');
  expect(last?.disabledCategories).toContain('CASING');
  expect((await storedSettings(serviceWorker)).dictionary).toEqual([]);
});

test('LTE-16: hybrid takes spelling from LanguageTool and clarity from Claude (the MockEngine)', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
  setScenario,
}) => {
  await setScenario({ check: { issues: [TEH, SOME_WORDY] } });
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
    { engine: 'hybrid', key: true },
  );
  const drawn = await write(page, serviceWorker, '#note', 'I saw teh cat in order to pet it', 2);
  expect(words(drawn)).toEqual(['teh', 'in order to']);
  // "teh" is LanguageTool's: Claude's own spelling suggestion is left out.
  const card = await cardFor(page, drawn[0] as UnderlineInfo);
  await expect(card).toContainText('Possible spelling mistake found.');
  await expect(card).not.toContainText('Looks like a typo.');
  expect(await claudeChecks(serviceWorker)).toBeGreaterThan(0);
  expect(languageTool.requests.length).toBeGreaterThan(0);
});

test("LTE-16, LTE-01: hybrid without a key runs LanguageTool's half and asks for nothing", async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
  setScenario,
}) => {
  await setScenario({ check: { issues: [TEH, SOME_WORDY] } });
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
    { engine: 'hybrid' },
  );
  const drawn = await write(page, serviceWorker, '#note', 'I saw teh cat in order to pet it', 1);
  expect(words(drawn)).toEqual(['teh']);
  await expect(page.getByTestId('nib-badge')).toHaveAttribute('data-state', 'issues');
  expect(await claudeChecks(serviceWorker)).toBe(0);
  expect(await toolbarBadge(serviceWorker)).toBe('');
});

test('LTE-08, LTE-01: Options asks for access when you choose LanguageTool, tests the server, and gives access back for Claude', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
}) => {
  await preapprove(context, extensionId, LOOPBACK_PATTERN);
  const options = await engineSection(context, extensionId);
  const result = options.getByTestId('engine-result');
  // No key and Claude checks: the toolbar asks for a key.
  await expect.poll(() => toolbarBadge(serviceWorker)).toBe('!');

  // The address of your server, then Test: a fixed sentence, never your text.
  await options.getByRole('textbox', { name: 'Your LanguageTool server' }).fill(languageTool.url);
  await options.getByRole('button', { name: 'Save address' }).click();
  await expect(result).toHaveText('Address saved.');
  await options.getByRole('button', { name: 'Test connection' }).click();
  await expect(result).toHaveText(/^✓ LanguageTool 6\.8 answered in \d+ ms\.$/);
  expect(sentTexts(languageTool)).toEqual(['Nib is checking that this server works.']);
  // Claude still checks, so the access the test needed is given back.
  await expect.poll(() => hasServerAccess(serviceWorker)).toBe(false);

  // Choosing LanguageTool asks Chrome for access; the "!" goes.
  await preapprove(context, extensionId, LOOPBACK_PATTERN);
  // The choice shows once Chrome gave access and it is saved, so click, then wait.
  const languageToolRadio = options.getByRole('radio', { name: /^LanguageTool/ });
  await languageToolRadio.click();
  await expect(result).toHaveText('Live checks now use LanguageTool.');
  await expect(languageToolRadio).toBeChecked();
  await expect.poll(() => hasServerAccess(serviceWorker)).toBe(true);
  await expect.poll(() => toolbarBadge(serviceWorker)).toBe('');
  await expect(options.getByTestId('engine-access')).toHaveCount(0);

  // Back to Claude: the access goes back, and the "!" returns.
  const claudeRadio = options.getByRole('radio', { name: /^Claude/ });
  await claudeRadio.click();
  await expect(result).toHaveText('Live checks now use Claude.');
  await expect(claudeRadio).toBeChecked();
  await expect.poll(() => hasServerAccess(serviceWorker)).toBe(false);
  await expect.poll(() => toolbarBadge(serviceWorker)).toBe('!');
});

test('LTE-07: without access the Badge says so, and Options gets it back with Allow access', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
}) => {
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
    { access: false },
  );
  await page.locator('#note').click();
  await page.keyboard.type('I saw teh cat');
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toHaveAttribute('data-state', 'error');
  expect(languageTool.requests).toEqual([]);
  await badge.click();
  const issues = page.getByTestId('nib-issues');
  await expect(issues.locator('.issues-summary')).toHaveText(
    'Nib needs your permission to reach your LanguageTool server. Allow it in Options → Checking engine.',
  );
  await issues.getByRole('button', { name: 'Checking engine' }).click();
  const engine = await optionsAt(context, 'engine');
  // Chrome would ask you here; the test pre-approves the answer.
  await preapprove(context, extensionId, LOOPBACK_PATTERN);
  await engine.getByTestId('engine-access').getByRole('button', { name: 'Allow access' }).click();
  await expect(engine.getByTestId('engine-result')).toHaveText(
    'Access allowed. Live checks can reach your server.',
  );
  await expect.poll(() => hasServerAccess(serviceWorker)).toBe(true);
  await expect(engine.getByTestId('engine-access')).toHaveCount(0);

  // The next check goes through.
  await page.bringToFront();
  await page.getByTestId('nib-panel').getByRole('button', { name: 'Close' }).click();
  const drawn = await write(page, serviceWorker, '#note', ' today', 1);
  expect(words(drawn)).toEqual(['teh']);
  await expect(badge).toHaveAttribute('data-state', 'issues');
});

test('LTE-17: LanguageTool checks show at $0 in the usage dashboard and leave the budget alone', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
}) => {
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
  );
  await write(page, serviceWorker, '#note', 'I saw teh cat', 1);
  await write(page, serviceWorker, '#note', ' and a apple', 2);

  const usage = await fromExtensionPage<{
    days: Record<string, { checks: number; usd: number; models: Record<string, { usd: number }> }>;
  }>(context, { type: 'usage.get' });
  const today = Object.values(usage.days)[0];
  expect(today?.checks).toBeGreaterThanOrEqual(2);
  expect(today?.usd).toBe(0);
  expect(Object.keys(today?.models ?? {})).toEqual(['languagetool']);

  const options = await engineSection(context, extensionId);
  const row = options.getByTestId('usage-models').getByRole('row', { name: /LanguageTool/ });
  await expect(row).toContainText('LanguageTool (your server, free)');
  await expect(row).toContainText('$0.00');
  await expect(options.getByTestId('budget-languagetool')).toContainText('cost $0');
  await expect(options.getByTestId('budget-day')).toContainText('$0.00');
});

test('LTE-20, PRV-04: with LanguageTool, what you type goes to your server only, never to disk or a log', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
}) => {
  test.setTimeout(60_000);
  const typed = 'Quixotrel';
  const lines: string[] = [];
  context.on('console', (message) => lines.push(message.text()));
  serviceWorker.on('console', (message) => lines.push(message.text()));
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
  );
  await write(page, serviceWorker, '#note', `${typed} saw teh cat`, 1);
  expect(sentTexts(languageTool).some((text) => text.includes(typed))).toBe(true);

  // On disk: the same scan as security.spec.ts PRV-04. The check cache, keyed
  // by hash, lives in storage.session: memory, never the disk (PLAN 3.10 rule 6).
  await serviceWorker.evaluate((canary) => chrome.storage.local.set({ 'nib.e2e': canary }), CANARY);
  const profile = await profilePath(await context.newPage());
  await expect
    .poll(() => filesWith(profile, CANARY), { message: 'the scan finds storage.local on disk' })
    .toEqual([expect.stringMatching(/^Local Extension Settings/)]);
  expect(await filesWith(profile, typed), 'your text on disk').toEqual([]);
  const stored = await serviceWorker.evaluate(async () =>
    JSON.stringify(
      await Promise.all([chrome.storage.local.get(null), chrome.storage.sync.get(null)]),
    ),
  );
  expect(stored).not.toContain(typed);

  // The diagnostics say whether the server is on this computer, never its address.
  const diag = JSON.stringify(await fromExtensionPage(context, { type: 'diag.list' }));
  expect(diag).not.toContain(typed);
  expect(diag).not.toContain(languageTool.url);
  expect(lines.filter((line) => line.includes(typed))).toEqual([]);
});

test('LTE-21: switching engines back and forth costs nothing: each engine keeps its own answers', async ({
  context,
  extensionId,
  serviceWorker,
  languageTool,
  setScenario,
}) => {
  await setScenario({ check: { issues: [TEH] } });
  const page = await openWithLanguageTool(
    { context, extensionId, serviceWorker, languageTool },
    'chat',
    { key: true },
  );
  const fillNote = async () => {
    await page.locator('#note').fill('I saw teh cat');
    await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(1);
  };
  await fillNote();
  const sent = languageTool.requests.length;
  await setEngine(context, 'claude', languageTool.url);
  await page.goto(page.url());
  await fillNote();
  expect(await claudeChecks(serviceWorker)).toBeGreaterThan(0);
  await setEngine(context, 'languagetool', languageTool.url);
  await page.goto(page.url());
  await fillNote();
  // The same text with the same engine came from the cache.
  expect(languageTool.requests.length).toBe(sent);
});
