import type { Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type RecoveryCode, recoveryFor } from '../../src/content/ui/Recovery';
import { badgeLabel } from '../../src/content/live/badge-state';
import { ERROR_CODES, ERROR_INFO, type ErrorCode } from '../../src/shared/errors';
import { expect, test } from './fixtures';
import { TEH } from './live-helpers';
import { optionsAt, stopServiceWorker } from './helpers';
import { fromExtensionPage, nibRunning, openSite, pressCommand, serveFixtures } from './sites';

/**
 * Error UX review (docs/PLAN.md task 5.5): every error code, as a rewrite
 * and as a live check ends with it, shows its message and its way out
 * (`recoveryFor`): Options at the setting that fixes it, the Anthropic
 * Console, Retry, or nothing where nothing helps. With the MockEngine:
 * nothing is sent.
 *
 * `NIB_ERROR_SHOTS=1 npx playwright test errors` also saves a screenshot of
 * each state to docs/errors/ and writes the table in docs/ERRORS.md.
 */

const SHOTS = process.env.NIB_ERROR_SHOTS === '1';
const DOCS = path.resolve(import.meta.dirname, '../../docs');

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** What the panel says for a rewrite that ended with `code`. */
function rewriteText(code: RecoveryCode): string {
  if (code === 'CONNECTION_LOST') return 'Connection lost.';
  if (code === 'REFUSED') return "Couldn't rewrite this text.";
  return ERROR_INFO[code].message;
}

function labels(code: RecoveryCode, canRetry: boolean, canOverride = false): string[] {
  return recoveryFor(code, { canRetry, canOverride }).map((step) => step.label);
}

/** The labels of the buttons and links in a recovery row, in order. */
async function shownActions(scope: ReturnType<Page['getByTestId']>): Promise<string[]> {
  const row = scope.getByTestId('nib-recovery');
  if ((await row.count()) === 0) return [];
  return row.locator('button, a').allInnerTexts();
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await mkdir(path.join(DOCS, 'errors'), { recursive: true });
  await page
    .getByTestId('nib-panel')
    .screenshot({ path: path.join(DOCS, 'errors', `${name}.png`) });
}

/**
 * Every code a rewrite can end with. ABORTED is Cancel ("Cancelled. Nothing
 * was changed."). Rewrites always use Claude, never LanguageTool (Phase 6c).
 */
const REWRITE_CODES = ERROR_CODES.filter(
  (code) =>
    code !== 'ABORTED' &&
    code !== 'UNSUPPORTED_PAGE' &&
    code !== 'NO_KEY' &&
    !code.startsWith('LT_'),
);

test('task 5.5: every rewrite error shows its message and its way out', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(120_000);
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    'x',
  ]);
  await page.locator('#ta').fill('I has an apple.');
  for (const code of REWRITE_CODES) {
    await test.step(code, async () => {
      await setScenario({ rewrite: { chunks: [], error: code } });
      await page.locator('#ta').click();
      await pressCommand(serviceWorker, page);
      const panel = page.getByTestId('nib-panel');
      await panel.getByRole('button', { name: 'Polish' }).click();
      const error = page.getByTestId('nib-error');
      await expect(error).toHaveAttribute('data-code', code);
      await expect(error.locator('p')).toHaveText(rewriteText(code));
      expect(await shownActions(error)).toEqual(labels(code, true));
      await shoot(page, `rewrite-${code}`);
      await panel.getByRole('button', { name: 'Close' }).click();
      await expect(panel).toHaveCount(0);
    });
  }
});

test('task 5.5, NET-01, NET-07: no key, and a cap you may go over, in the rewrite panel', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    'I have an apple.',
  ]);
  await page.locator('#ta').fill('I has an apple.');
  const panel = page.getByTestId('nib-panel');
  const error = page.getByTestId('nib-error');

  // A cap reached with the hard stop off: Rewrite anyway.
  await serviceWorker.evaluate(async () => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const settings = (await chrome.storage.local.get('nib.settings'))['nib.settings'] as {
      budget: { hardStop: boolean };
    };
    settings.budget.hardStop = false;
    await chrome.storage.local.set({
      'nib.settings': settings,
      'nib.usage': { days: { [day]: { usd: 1, requests: 1, inTokens: 0, outTokens: 0 } } },
    });
  });
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(error).toHaveAttribute('data-code', 'BUDGET_EXCEEDED');
  expect(await shownActions(error)).toEqual(labels('BUDGET_EXCEEDED', true, true));
  await shoot(page, 'rewrite-BUDGET_EXCEEDED-override');
  await panel.getByRole('button', { name: 'Close' }).click();

  // No key: Add your key opens Options at the key.
  await fromExtensionPage(context, { type: 'key.clear' });
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(error).toHaveAttribute('data-code', 'NO_KEY');
  await expect(error.locator('p')).toHaveText(ERROR_INFO.NO_KEY.message);
  expect(await shownActions(error)).toEqual(labels('NO_KEY', true));
  await shoot(page, 'rewrite-NO_KEY');
  await error.getByRole('button', { name: 'Add your key' }).click();
  await expect(await optionsAt(context, 'key')).toHaveURL(/options\.html$/);
});

test('task 5.5, TIM-13: the service worker stops during a rewrite: "Connection lost." with Retry', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await setScenario({ delayMs: 30_000, rewrite: { chunks: ['I have an apple.'] } });
  await page.locator('#ta').fill('I has an apple.');
  await pressCommand(serviceWorker, page);
  const panel = page.getByTestId('nib-panel');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-thinking')).toBeVisible();
  await stopServiceWorker(context, extensionId, { restarts: true });
  const error = page.getByTestId('nib-error');
  await expect(error).toHaveAttribute('data-code', 'CONNECTION_LOST');
  await expect(error.locator('p')).toHaveText(rewriteText('CONNECTION_LOST'));
  expect(await shownActions(error)).toEqual(labels('CONNECTION_LOST', true));
  await shoot(page, 'rewrite-CONNECTION_LOST');
  // Nothing was replaced.
  await expect(page.locator('#ta')).toHaveValue('I has an apple.');
});

/** Type one more character, so the field is checked again. */
async function checkAgain(page: Page, text: string): Promise<void> {
  await page.locator('#note').click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

async function liveState(
  page: Page,
  code: ErrorCode,
  kind: 'error' | 'offline' | 'budget',
): Promise<void> {
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toHaveAttribute('data-state', kind);
  const state =
    kind === 'error'
      ? ({ kind, code } as const)
      : kind === 'budget'
        ? ({ kind, limit: 'day' } as const)
        : ({ kind } as const);
  await expect(badge).toHaveAttribute('aria-label', `Nib: ${badgeLabel(state)}`);
  await badge.click();
  const issues = page.getByTestId('nib-issues');
  await expect(issues).toHaveAttribute('data-state', kind);
  await expect(issues.locator('.issues-summary')).toHaveText(badgeLabel(state));
  // Live checks try again on their own: no Retry, only a setting that fixes it.
  expect(await shownActions(issues)).toEqual(
    kind === 'offline' ? [] : labels(kind === 'budget' ? 'BUDGET_EXCEEDED' : code, false),
  );
  await shoot(page, `live-${code}`);
  await page.getByTestId('nib-panel').getByRole('button', { name: 'Close' }).click();
}

/**
 * A live check that fails logs `[nib] engine.error` (src/background/router.ts
 * `levelOf`): at error level, except the codes a user meets in normal use.
 * Here they are the point of the test, so take them out of the console
 * errors the fixture checks; anything else still fails the test.
 */
function expectEngineErrors(consoleErrors: string[], codes: readonly ErrorCode[]): void {
  const expected = new RegExp(
    `\\[nib\\] engine\\.error \\{code: (${codes.join('|')}), kind: check\\.request\\}$`,
  );
  const rest = consoleErrors.filter((line) => !expected.test(line));
  consoleErrors.splice(0, consoleErrors.length, ...rest);
}

/** Codes a live check can end with, in an order where none stops the next from being asked. */
const LIVE_CODES: ErrorCode[] = [
  'BAD_MODEL',
  'FORBIDDEN',
  'OVERLOADED',
  'NETWORK',
  'TIMEOUT',
  'REFUSED',
  'TRUNCATED',
  'BAD_RESPONSE',
  'BAD_REQUEST',
  'TOO_LARGE',
  'BILLING',
  'UNKNOWN',
  'OFFLINE',
  // The queue then pauses every check for a while (NET-03): last.
  'RATE_LIMITED',
];

test('task 5.5: every live-check error shows on the Badge and in its panel, with its way out', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  consoleErrors,
}) => {
  test.setTimeout(120_000);
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  for (const [index, code] of LIVE_CODES.entries()) {
    await test.step(code, async () => {
      await setScenario({ check: { issues: [TEH], error: code } });
      await checkAgain(page, index === 0 ? 'I has teh plan' : ` ${index}`);
      await liveState(page, code, code === 'OFFLINE' ? 'offline' : 'error');
    });
  }
  expectEngineErrors(consoleErrors, LIVE_CODES);
});

test('task 5.5, NET-02, NET-07: a rejected key and a spent budget on the Badge', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  consoleErrors,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH], error: 'BUDGET_EXCEEDED' } });
  await checkAgain(page, 'I has teh plan');
  await liveState(page, 'BUDGET_EXCEEDED', 'budget');

  // A new page starts without the budget's pause.
  await page.reload();
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  await setScenario({ check: { issues: [TEH], error: 'BAD_KEY' } });
  await checkAgain(page, 'I has teh plan');
  await liveState(page, 'BAD_KEY', 'error');

  await fromExtensionPage(context, { type: 'key.clear' });
  await checkAgain(page, '!');
  await liveState(page, 'NO_KEY', 'error');
  expectEngineErrors(consoleErrors, ['BAD_KEY']);
});

test.afterAll(async () => {
  if (!SHOTS) return;
  const live = new Set<string>([...LIVE_CODES, 'BUDGET_EXCEEDED', 'BAD_KEY', 'NO_KEY']);
  const rewrite = new Set<string>([...REWRITE_CODES, 'NO_KEY']);
  const cell = (list: string[]) => (list.length ? list.join(', ') : '—');
  const rows = [...ERROR_CODES, 'CONNECTION_LOST' as const].map((code) => {
    const message = code === 'CONNECTION_LOST' ? rewriteText(code) : ERROR_INFO[code].message;
    const shots = [
      rewrite.has(code) || code === 'CONNECTION_LOST'
        ? `[rewrite](errors/rewrite-${code}.png)`
        : '',
      live.has(code) ? `[live](errors/live-${code}.png)` : '',
      code === 'BUDGET_EXCEEDED'
        ? '[rewrite, hard stop off](errors/rewrite-BUDGET_EXCEEDED-override.png)'
        : '',
    ].filter(Boolean);
    const action = code === 'CONNECTION_LOST' ? 'retry' : ERROR_INFO[code].action;
    return `| \`${code}\` | ${message.replace(/\|/g, '\\|')} | \`${action}\` | ${cell(labels(code, true))} | ${cell(labels(code, false))} | ${shots.join(' · ') || '—'} |`;
  });
  await writeFile(
    path.join(DOCS, 'ERRORS.md'),
    [
      '# Errors and how to get out of them',
      '',
      'Every error Nib can show (docs/PLAN.md section 3.5 and task 5.5): its message, its recovery action in `src/shared/errors.ts`, and the buttons that action becomes (`src/content/ui/Recovery.tsx`). A rewrite can be run again, so it offers Retry where trying again can help; live checks try again on their own at the next pause, so the Badge\'s panel offers only a setting that fixes the problem. "Options → …" buttons open Options at that section.',
      '',
      'Generated by `NIB_ERROR_SHOTS=1 npx playwright test errors` (`tests/e2e/errors.spec.ts`), which also checks every row against the build and saves the screenshots.',
      '',
      '| Code | Message | Action | In a rewrite | On the Badge (live checks) | Screenshots |',
      '|---|---|---|---|---|---|',
      ...rows,
      '',
      'Not shown as an error: `ABORTED` is Cancel ("Cancelled. Nothing was changed."); `UNSUPPORTED_PAGE` is for pages Nib cannot run on, where the popup says so and offers the Scratchpad. `CONNECTION_LOST` is the panel\'s own: the service worker stopped during a rewrite (TIM-13). On the Badge, `OFFLINE` and `BUDGET_EXCEEDED` have states of their own ("You\'re offline…", "Today\'s budget is used up…" or "This month\'s…").',
      '',
    ].join('\n'),
  );
});
