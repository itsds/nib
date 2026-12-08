import type { Page, Worker } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { fromExtensionPage, openSite, serveFixtures, topHook } from './sites';

/**
 * The Badge's states and the panel it opens (task 3.9): the number of
 * suggestions, checking, all good, paused, offline and budget, and Fix all,
 * which applies only clear correctness fixes, from the end backwards, and
 * skips any whose text changed (TIM-08, LLM-06, NET-05, NET-07).
 */

type Issue = NonNullable<NonNullable<MockScenarioInput['check']>['issues']>[number];
type Check = NonNullable<MockScenarioInput['check']>;

function spelling(original: string, fix: string): Issue {
  return {
    original,
    replacements: [fix],
    context_before: '',
    context_after: '',
    category: 'spelling',
    explanation: 'Looks like a typo.',
    confidence: 'high',
  };
}

const TEH = spelling('teh', 'the');
const SIX = [
  spelling('teh', 'the'),
  spelling('becuase', 'because'),
  spelling('recieve', 'receive'),
  spelling('wierd', 'weird'),
  spelling('untill', 'until'),
  spelling('seperate', 'separate'),
];
/** Not a correctness fix: Fix all leaves it (LLM-06). */
const WORDY: Issue = {
  original: 'in order to',
  replacements: ['to'],
  context_before: '',
  context_after: '',
  category: 'clarity',
  explanation: 'Shorter.',
  confidence: 'high',
};

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

interface Field {
  page: Page;
  sw: Worker;
  badge: ReturnType<Page['getByTestId']>;
  drawn: () => Promise<UnderlineInfo[]>;
}

async function note(setup: Parameters<typeof openSite>[0], check: Check): Promise<Field> {
  const page = await openSite(setup, 'chat', []);
  await setup.setScenario({ check });
  const sw = setup.serviceWorker;
  return {
    page,
    sw,
    badge: page.getByTestId('nib-badge'),
    drawn: async () =>
      (await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines')).drawn.filter(
        (d) => d.field === 'note',
      ),
  };
}

test('3.9: the Badge shows checking, then the count, then all good', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const f = await note(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [TEH], delayMs: 800 },
  );
  await f.page.locator('#note').click();
  await expect(f.badge).toHaveAttribute('data-state', 'idle');
  await f.page.keyboard.type('Remember teh milk please');
  await expect(f.badge).toHaveAttribute('data-state', 'checking');
  await expect(f.badge).toHaveAttribute('data-state', 'issues');
  await expect(f.badge).toHaveText('1');
  await expect(f.badge).toHaveAttribute('aria-label', 'Nib: 1 suggestion');

  // Fixed by hand: re-checked, all good.
  await f.page.keyboard.press('Control+a');
  await f.page.keyboard.type('Remember the milk please');
  await expect(f.badge).toHaveAttribute('data-state', 'ok');
  await expect(f.badge).toHaveText('✓');
});

test('NET-05: offline the Badge says so and nothing is sent; back online, checks resume', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const f = await note({ context, extensionId, serviceWorker, setScenario }, { issues: [TEH] });
  await f.page.locator('#note').click();
  await context.setOffline(true);
  await expect(f.badge).toHaveAttribute('data-state', 'offline');
  await f.page.keyboard.type('Remember teh milk please');
  await f.page.waitForTimeout(1_500);
  expect(await f.drawn()).toEqual([]);
  await context.setOffline(false);
  await expect.poll(async () => (await f.drawn()).length).toBe(1);
  await expect(f.badge).toHaveAttribute('data-state', 'issues');
});

test('NET-07: at the daily cap live checks pause and the Badge shows the budget', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const f = await note({ context, extensionId, serviceWorker, setScenario }, { issues: [TEH] });
  await serviceWorker.evaluate(async () => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await chrome.storage.local.set({
      'nib.usage': { days: { [day]: { usd: 1.5, requests: 9, inTokens: 0, outTokens: 0 } } },
    });
  });
  await f.page.locator('#note').click();
  await f.page.keyboard.type('Remember teh milk please');
  await expect(f.badge).toHaveAttribute('data-state', 'budget');
  await expect(f.badge).toHaveText('$');
  expect(await f.drawn()).toEqual([]);
});

test('USR-05: paused, the Badge stays and says so', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const f = await note({ context, extensionId, serviceWorker, setScenario }, { issues: [TEH] });
  await f.page.locator('#note').click();
  await expect(f.badge).toHaveAttribute('data-state', 'idle');
  await fromExtensionPage(context, { type: 'pause.set', until: Date.now() + 3_600_000 });
  await f.page.locator('#note').click();
  await expect(f.badge).toHaveAttribute('data-state', 'paused');
  await f.page.keyboard.type('Remember teh milk please');
  await f.page.waitForTimeout(1_500);
  expect(await f.drawn()).toEqual([]);
});

test('TIM-08, LLM-06: Fix all applies the clear fixes from the end, skips a stale one: "Applied 5 of 6"', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const f = await note(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [...SIX, WORDY] },
  );
  const text = 'teh plan is wierd becuase we recieve it untill noon in order to seperate the parts';
  await f.page.locator('#note').click();
  await f.page.keyboard.type(text);
  await expect.poll(async () => (await f.drawn()).length).toBe(7);
  await expect(f.badge).toHaveText('7');

  await f.badge.click();
  const list = f.page.getByTestId('nib-issues');
  await expect(list.getByTestId('nib-issue')).toHaveCount(7);
  await expect(list).toContainText('7 suggestions');
  await expect(list.getByTestId('nib-fix-all')).toHaveText('Fix all (6)');

  // A site script changes one word after the panel listed it: here, as you
  // click Fix all (before Nib's handler), so nothing redraws in between.
  await f.page.locator('#note').evaluate((el) => {
    const ta = el as HTMLTextAreaElement;
    window.addEventListener(
      'click',
      () => {
        ta.value = ta.value.replace('wierd', 'wired');
      },
      { capture: true, once: true },
    );
  });
  await list.getByTestId('nib-fix-all').click();
  await expect(f.page.getByTestId('nib-toast')).toHaveText('Applied 5 of 6');
  await expect(f.page.locator('#note')).toHaveValue(
    'the plan is wired because we receive it until noon in order to separate the parts',
  );
  await expect(f.page.getByTestId('nib-panel')).toHaveCount(0);
  expect(await f.page.evaluate(() => document.activeElement?.id)).toBe('note');
});

test('3.9: choosing a suggestion in the panel opens its card', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const f = await note(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [TEH, WORDY] },
  );
  await f.page.locator('#note').click();
  await f.page.keyboard.type('teh plan works in order to win');
  await expect.poll(async () => (await f.drawn()).length).toBe(2);
  await f.badge.click();
  // Listed in text order; Fix all counts only the spelling fix (LLM-06).
  const items = f.page.getByTestId('nib-issue');
  await expect(items).toHaveCount(2);
  await expect(f.page.getByTestId('nib-fix-all')).toHaveText('Fix all (1)');
  await items.nth(1).click();
  await expect(f.page.getByTestId('nib-panel')).toHaveCount(0);
  const card = f.page.getByTestId('nib-card');
  await expect(card).toHaveAttribute('data-focused', 'true');
  await expect(card).toHaveAttribute('aria-label', 'Clarity suggestion');
  // The card takes focus once it is placed; Esc then closes it.
  await expect
    .poll(() =>
      f.page.evaluate(() => {
        const active = document.querySelector('nib-root')?.shadowRoot?.activeElement;
        return Boolean(active?.closest('[data-testid="nib-card"]'));
      }),
    )
    .toBe(true);
  await f.page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  expect(await f.page.evaluate(() => document.activeElement?.id)).toBe('note');
});
