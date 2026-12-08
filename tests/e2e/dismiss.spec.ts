import type { Page } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { openFixture, openSite, nibRunning, serveFixtures, topHook, ENABLED } from './sites';

/**
 * Dismiss memory (task 3.10, USR-02, LLM-05): a dismissed suggestion stays
 * dismissed in that context for 30 days, in every tab and after a reload.
 * Storage keeps a hash and a time, never the text.
 */

type Issue = NonNullable<NonNullable<MockScenarioInput['check']>['issues']>[number];

const TEH: Issue = {
  original: 'teh',
  replacements: ['the'],
  context_before: '',
  context_after: '',
  category: 'spelling',
  explanation: 'Looks like a typo.',
  confidence: 'high',
};
const SENTENCE = 'Remember to buy teh milk on the way home';
const DAY = 86_400_000;

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function underlines(sw: Parameters<typeof topHook>[0], page: Page) {
  return (await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines')).drawn.filter(
    (d) => d.field === 'note',
  );
}

/** Type the sentence into the note field and wait until its check is done. */
async function write(page: Page, state: 'issues' | 'ok') {
  await page.locator('#note').click();
  await page.keyboard.type(SENTENCE);
  await expect(page.getByTestId('nib-badge')).toHaveAttribute('data-state', state);
}

test('USR-02, LLM-05: a dismissed suggestion stays dismissed in a new tab, and returns after 30 days', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await write(page, 'issues');
  const [teh] = await underlines(serviceWorker, page);
  if (!teh) throw new Error('no underline');
  await page.mouse.move((teh.box.left + teh.box.right) / 2, (teh.box.top + teh.box.bottom) / 2);
  const card = page.getByTestId('nib-card');
  await card.getByTestId('nib-card-dismiss').click();
  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await underlines(serviceWorker, page)).length).toBe(0);

  // Stored as a hash and a time only (PRV-04).
  const stored = async () =>
    serviceWorker.evaluate(
      async () =>
        (await chrome.storage.local.get('nib.dismissed'))['nib.dismissed'] as Record<
          string,
          number
        >,
    );
  await expect.poll(async () => Object.keys((await stored()) ?? {}).length).toBe(1);
  const entries = await stored();
  expect(JSON.stringify(entries)).toMatch(/^\{"i[0-9a-z]+":\d+\}$/);
  expect(JSON.stringify(entries)).not.toContain('teh');

  // A new tab, the same sentence: the check is done and nothing is underlined.
  // (The E2E hook finds a tab by its address: one chat tab at a time.)
  await page.close();
  const second = await openFixture(context, ENABLED, 'chat');
  await expect.poll(() => nibRunning(serviceWorker, second)).toBe(true);
  await write(second, 'ok');
  expect(await underlines(serviceWorker, second)).toEqual([]);
  await second.close();

  // Thirty days later the suggestion may come back.
  await serviceWorker.evaluate(async (age) => {
    const all = (await chrome.storage.local.get('nib.dismissed'))['nib.dismissed'] as Record<
      string,
      number
    >;
    const old = Object.fromEntries(Object.keys(all).map((key) => [key, Date.now() - age]));
    await chrome.storage.local.set({ 'nib.dismissed': old });
  }, 30 * DAY);
  const third = await openFixture(context, ENABLED, 'chat');
  await expect.poll(() => nibRunning(serviceWorker, third)).toBe(true);
  await write(third, 'issues');
  await expect.poll(async () => (await underlines(serviceWorker, third)).length).toBe(1);
});

test('USR-02: a different context is not dismissed', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await write(page, 'issues');
  const [teh] = await underlines(serviceWorker, page);
  if (!teh) throw new Error('no underline');
  await page.mouse.move((teh.box.left + teh.box.right) / 2, (teh.box.top + teh.box.bottom) / 2);
  await page.getByTestId('nib-card').getByTestId('nib-card-dismiss').click();
  await expect.poll(async () => (await underlines(serviceWorker, page)).length).toBe(0);

  // The same typo in another sentence is still underlined.
  await page.locator('#composer').click();
  await page.keyboard.type('Did you see teh game last night at all');
  await expect
    .poll(
      async () =>
        (await topHook<{ drawn: UnderlineInfo[] }>(serviceWorker, page, 'underlines')).drawn.filter(
          (d) => d.field === 'composer',
        ).length,
    )
    .toBe(1);
});
