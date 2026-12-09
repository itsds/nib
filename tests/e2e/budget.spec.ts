import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { badge, optionsAt } from './helpers';
import { TEH, checkCalls, storedSettings, underlinesIn } from './live-helpers';
import { openSite, pressCommand, serveFixtures } from './sites';

/**
 * The daily and monthly caps (docs/PLAN.md task 4.5, NET-07), with usage
 * mocked in storage: nothing here spends money.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** Spend already recorded for today, as the budget stores it (numbers only). */
async function spentToday(serviceWorker: Worker, usd: number): Promise<void> {
  await serviceWorker.evaluate(async (amount) => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await chrome.storage.local.set({
      'nib.usage': { days: { [day]: { usd: amount, requests: 1, inTokens: 0, outTokens: 0 } } },
    });
  }, usd);
}

async function budgetPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#budget`);
  await expect(page.getByRole('heading', { name: 'Budget' })).toBeVisible();
  return page;
}

async function setCaps(options: Page, daily: string, monthly: string): Promise<void> {
  await options.getByLabel('Daily cap ($)').fill(daily);
  await options.getByLabel('Monthly cap ($)').fill(monthly);
  await options.getByRole('button', { name: 'Save budget' }).click();
  await expect(options.getByTestId('budget-result')).toHaveText('Budget saved.');
}

test('NET-07, NET-12: at the monthly cap live checks pause until the 1st and the toolbar shows "$"; a higher cap lets them resume', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  // $1.20 today: a fifth of the daily cap, but over a $1 month.
  await spentToday(serviceWorker, 1.2);
  const options = await budgetPage(context, extensionId);
  await setCaps(options, '5', '1');
  await expect(options.getByTestId('budget-day')).toHaveAttribute('data-state', 'ok');
  await expect(options.getByTestId('budget-month')).toHaveAttribute('data-state', 'stop');
  await expect(options.getByTestId('budget-month')).toContainText('This month: $1.20 of $1.00');
  await expect(options.getByTestId('budget-month')).toContainText(
    'Cap reached: live checks are paused.',
  );
  await expect
    .poll(() => badge(serviceWorker))
    .toEqual({ text: '$', title: "Nib: this month's budget is used up" });

  await page.bringToFront();
  await page.locator('#note').click();
  await page.keyboard.type('Remember to buy teh milk');
  const pageBadge = page.getByTestId('nib-badge');
  await expect(pageBadge).toHaveAttribute('data-state', 'budget');
  // NET-12: the month's cap, not "until tomorrow".
  await expect(pageBadge).toHaveAttribute(
    'aria-label',
    "Nib: This month's budget is used up: live checks wait until the 1st",
  );
  expect(await underlinesIn(serviceWorker, page, 'note')).toEqual([]);
  expect(await checkCalls(serviceWorker)).toEqual([]);
  // The panel says the same and opens Options at the budget.
  await pageBadge.click();
  const issues = page.getByTestId('nib-issues');
  await expect(issues).toContainText("This month's budget is used up");
  await issues.getByRole('button', { name: 'Budget settings' }).click();
  // The address is cleared after, so the next button moves there again.
  await expect(await optionsAt(context, 'budget')).toHaveURL(/options\.html$/);

  // A higher cap reaches the open tab: checks start again and the "$" goes.
  await setCaps(options, '5', '20');
  await expect(options.getByTestId('budget-month')).toHaveAttribute('data-state', 'ok');
  await expect.poll(() => badge(serviceWorker)).toEqual({ text: '', title: 'Nib' });
  await page.bringToFront();
  await page.locator('#note').click();
  await page.keyboard.type(' today');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(1);
  expect((await storedSettings(serviceWorker)).budget).toEqual({
    dailyUsd: 5,
    monthlyUsd: 20,
    hardStop: true,
  });
});

test('NET-07: from 80% of the daily cap the toolbar, the popup and Options warn', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await spentToday(serviceWorker, 0.85);
  const options = await budgetPage(context, extensionId);
  await expect(options.getByTestId('budget-day')).toHaveAttribute('data-state', 'warn');
  await expect(options.getByTestId('budget-day')).toContainText('Over 80%.');
  await expect(options.getByTestId('budget-month')).toHaveAttribute('data-state', 'ok');
  await expect
    .poll(() => badge(serviceWorker))
    .toEqual({ text: '$', title: "Nib: over 80% of today's budget used" });
  expect(await serviceWorker.evaluate(() => chrome.action.getBadgeBackgroundColor({}))).toEqual([
    178, 106, 0, 255,
  ]);
});

test('NET-07: at the monthly cap a rewrite is blocked when the hard stop is on', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    'I have an apple.',
  ]);
  await spentToday(serviceWorker, 1);
  const options = await budgetPage(context, extensionId);
  await setCaps(options, '100', '1');

  await page.bringToFront();
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-error')).toHaveAttribute('data-code', 'BUDGET_EXCEEDED');
  await expect(page.getByTestId('nib-error')).toContainText(
    "You've reached your spending cap. Raise it in Options → Budget, or wait until it resets.",
  );
  await expect(page.getByRole('button', { name: 'Rewrite anyway' })).toHaveCount(0);
  expect(await mockCalls()).toEqual([]);
});

test('NET-07: at the monthly cap with the hard stop off, a rewrite asks first', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    'I have an apple.',
  ]);
  await spentToday(serviceWorker, 1);
  const options = await budgetPage(context, extensionId);
  await options.getByRole('checkbox', { name: /^Hard stop/ }).uncheck();
  await setCaps(options, '100', '1');
  expect((await storedSettings(serviceWorker)).budget).toEqual({
    dailyUsd: 100,
    monthlyUsd: 1,
    hardStop: false,
  });

  await page.bringToFront();
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-error')).toHaveAttribute('data-code', 'BUDGET_EXCEEDED');
  await page.getByRole('button', { name: 'Rewrite anyway' }).click();
  await expect(page.getByTestId('nib-output')).toHaveText('I have an apple.');
  expect(await mockCalls()).toEqual(['rewrite']);
});
