import type { Page, Worker } from '@playwright/test';
import type { AdapterInfo, LiveInfo, UnderlineInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { openSite, serveFixtures, topHook } from './sites';

/**
 * Sent or cleared fields and route changes (task 3.11) on the chat fixture:
 * a message sent on Enter, by a Send button that clears the box 400 ms
 * later from script, a claude.ai-style prompt reset after Enter, a field
 * removed, a pushState route that hides the composer's view, and focus
 * moving between fields (TIM-09, TIM-11, TIM-12, FLD-13, FLD-14,
 * SITE-CL-04).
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
const BECAUSE = spelling('becuase', 'because');

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

interface Chat {
  page: Page;
  sw: Worker;
  drawn: (field: string) => Promise<UnderlineInfo[]>;
  /** The mock's check log: 'check' for each request, 'check.abort' for each cancelled one. */
  checks: () => Promise<string[]>;
  live: (selector: string) => Promise<LiveInfo | null>;
}

async function chat(setup: Parameters<typeof openSite>[0], check: Check): Promise<Chat> {
  const page = await openSite(setup, 'chat', []);
  await setup.setScenario({ check });
  const sw = setup.serviceWorker;
  return {
    page,
    sw,
    drawn: async (field) =>
      (await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines')).drawn.filter(
        (d) => d.field === field,
      ),
    checks: () =>
      sw.evaluate(async () => {
        const stored = (await chrome.storage.local.get('nib.mock.checks'))['nib.mock.checks'];
        return Array.isArray(stored) ? stored.map((c: { method: string }) => c.method) : [];
      }),
    live: async (selector) => {
      const found = await topHook<AdapterInfo | null>(sw, page, 'find', selector);
      return found ? topHook<LiveInfo | null>(sw, page, 'live', found.index) : null;
    },
  };
}

test('TIM-09: Enter sends while a check is out: the check is cancelled and nothing is drawn', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [TEH], delayMs: 2_500 },
  );
  await c.page.locator('#composer').click();
  await c.page.keyboard.type('I saw teh cat today');
  const badge = c.page.getByTestId('nib-badge');
  await expect(badge).toHaveAttribute('data-state', 'checking');
  await c.page.keyboard.press('Enter');
  await expect(c.page.locator('#count')).toHaveText('1');
  // Cancelled at the engine, or before it got there if the cancel arrived
  // while the background was still preparing the request.
  const settled = async () => {
    const log = await c.checks();
    return log.length === 0 || (log.at(-1) === 'check.abort' && log.length === 2) ? log : null;
  };
  await expect.poll(settled).not.toBeNull();
  await expect(badge).toHaveAttribute('data-state', 'idle');
  // Past the time the answer would have come: still nothing, and nothing more.
  await c.page.waitForTimeout(2_800);
  expect(await c.drawn('composer')).toEqual([]);
  expect([[], ['check', 'check.abort']]).toContainEqual(await c.checks());
});

test('TIM-09: a Send button that clears the box later, from script, takes the underlines with it', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, { issues: [TEH] });
  await c.page.locator('#composer').click();
  await c.page.keyboard.type('I saw teh cat today');
  await expect.poll(async () => (await c.drawn('composer')).length).toBe(1);
  await c.page.locator('#send').click();
  await expect(c.page.locator('#count')).toHaveText('1');
  await expect.poll(async () => (await c.drawn('composer')).length, { timeout: 2_000 }).toBe(0);
  expect(await c.live('#composer')).toMatchObject({ status: { state: 'idle' }, issues: [] });
  expect(await c.checks()).toEqual(['check']);
});

test('SITE-CL-04: a claude.ai-style prompt reset after Enter loses its underlines', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, { issues: [TEH] });
  await c.page.locator('#rich').click();
  await c.page.keyboard.type('Please fix teh grammar in this text');
  await expect.poll(async () => (await c.drawn('rich')).length).toBe(1);
  await c.page.keyboard.press('Enter');
  await expect(c.page.locator('#count')).toHaveText('1');
  await expect.poll(async () => (await c.drawn('rich')).length).toBe(0);
  await expect(c.page.getByTestId('nib-badge')).toHaveAttribute('data-state', 'idle');
  // Typing again checks again.
  await c.page.keyboard.type('And teh next one please');
  await expect.poll(async () => (await c.drawn('rich')).length).toBe(1);
});

test('FLD-13: a field removed while its check is out: the check is cancelled', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [TEH], delayMs: 2_500 },
  );
  await c.page.locator('#note').click();
  await c.page.keyboard.type('Remember teh milk please');
  await expect(c.page.getByTestId('nib-badge')).toHaveAttribute('data-state', 'checking');
  await c.page.locator('#note').evaluate((el) => el.closest('label')?.remove());
  await expect.poll(c.checks).toEqual(['check', 'check.abort']);
  await expect.poll(async () => topHook(c.sw, c.page, 'find', '#note')).toBeNull();
  await c.page.waitForTimeout(2_800);
  expect(await c.drawn('note')).toEqual([]);
});

test('TIM-11, FLD-14: each field keeps its own underlines; moving focus checks nothing again', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [TEH, BECAUSE] },
  );
  const badge = c.page.getByTestId('nib-badge');
  await c.page.locator('#note').click();
  await c.page.keyboard.type('Remember teh milk please');
  await expect.poll(async () => (await c.drawn('note')).length).toBe(1);
  await c.page.locator('#composer').click();
  await c.page.keyboard.type('Late becuase of the rain today');
  await expect.poll(async () => (await c.drawn('composer')).length).toBe(1);
  await expect(badge).toHaveText('1');
  // The note keeps its underline while it is on screen.
  expect((await c.drawn('note')).map((d) => d.at)).toEqual(['teh']);
  expect((await c.drawn('composer')).map((d) => d.at)).toEqual(['becuase']);
  expect(await c.checks()).toEqual(['check', 'check']);

  // Back to the note, and away again: no edit, no new check.
  await c.page.locator('#note').click();
  await c.page.waitForTimeout(1_200);
  await c.page.locator('#composer').click();
  await c.page.waitForTimeout(1_200);
  expect(await c.checks()).toEqual(['check', 'check']);
  expect((await c.drawn('note')).length).toBe(1);
});

test('TIM-12: a route change that hides the view drops its live state and cancels its check', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat(
    { context, extensionId, serviceWorker, setScenario },
    { issues: [TEH], delayMs: 1_500 },
  );
  await c.page.locator('#composer').click();
  await c.page.keyboard.type('I saw teh cat today');
  await expect(c.page.getByTestId('nib-badge')).toHaveAttribute('data-state', 'checking');
  await c.page.locator('#to-random').click();
  await expect(c.page).toHaveURL(/#random$/);
  await expect.poll(() => c.live('#composer')).toBeNull();
  await expect.poll(c.checks).toEqual(['check', 'check.abort']);

  // The new view's field works as usual.
  await c.page.locator('#composer-random').click();
  await c.page.keyboard.type('Did you see teh game');
  await expect.poll(async () => (await c.drawn('composer-random')).length).toBe(1);

  // Back on #general, the composer starts afresh when you use it.
  await c.page.locator('#to-general').click();
  await expect(c.page).toHaveURL(/#general$/);
  await c.page.locator('#composer').click();
  await expect.poll(async () => (await c.drawn('composer')).length).toBe(1);
  expect((await c.drawn('composer-random')).length).toBe(0);
});
