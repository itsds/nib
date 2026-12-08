import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { SOME_WORDY, TEH, underlinesIn } from './live-helpers';
import { openSite, serveFixtures } from './sites';

/**
 * The usage dashboard (docs/PLAN.md task 4.6): numbers per month, day and
 * model, with accepted and dismissed counts. Usage is mocked in storage or
 * comes from the mock engine: nothing here spends money.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function usagePage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#usage`);
  await expect(page.getByRole('heading', { name: 'Usage' })).toBeVisible();
  return page;
}

function stat(page: Page, label: string) {
  return page.getByTestId('usage-summary').locator('div').filter({ hasText: label }).locator('dd');
}

/** Today, the same day last month and a month folded long ago, as YYYY-MM(-DD). */
async function calendar(serviceWorker: Worker) {
  return serviceWorker.evaluate(() => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const now = new Date();
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const old = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const month = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    return {
      today: `${month(now)}-${pad(now.getDate())}`,
      lastMonthDay: `${month(last)}-15`,
      thisMonth: month(now),
      lastMonth: month(last),
      oldMonth: month(old),
    };
  });
}

test('the dashboard shows each month by model and by day; older months as totals (EXT-11)', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const when = await calendar(serviceWorker);
  const period = (usd: number, checks: number, rewrites: number) => ({
    usd,
    requests: checks + rewrites,
    inTokens: checks * 1_000 + rewrites * 2_000,
    outTokens: checks * 100 + rewrites * 500,
    checks,
    rewrites,
    accepted: 4,
    dismissed: 1,
    models: {
      'claude-haiku-5-5': {
        usd: usd / 4,
        requests: checks,
        inTokens: checks * 1_000,
        outTokens: checks * 100,
      },
      'claude-opus-5-5': {
        usd: (usd * 3) / 4,
        requests: rewrites,
        inTokens: rewrites * 2_000,
        outTokens: rewrites * 500,
      },
    },
  });
  await serviceWorker.evaluate(async (value) => chrome.storage.local.set({ 'nib.usage': value }), {
    days: {
      [when.today]: period(0.4, 30, 2),
      [when.lastMonthDay]: period(1.2, 90, 6),
    },
    months: { [when.oldMonth]: period(3, 400, 20) },
  });

  const page = await usagePage(context, extensionId);
  const month = page.getByLabel('Month', { exact: true });
  await expect(month).toHaveValue(when.thisMonth);
  await expect(stat(page, 'Estimated cost')).toHaveText('$0.40');
  await expect(stat(page, 'Checks')).toHaveText('30');
  await expect(stat(page, 'Rewrites')).toHaveText('2');
  await expect(stat(page, 'API calls')).toHaveText('32');
  await expect(stat(page, 'Tokens in')).toHaveText('34,000');
  await expect(stat(page, 'Suggestions accepted')).toHaveText('4');
  await expect(stat(page, 'Suggestions dismissed')).toHaveText('1');
  const models = page.getByTestId('usage-models').locator('tbody tr');
  await expect(models).toHaveText([
    /claude-opus-5-5\s*2\s*4,000\s*1,000\s*\$0\.30/,
    /claude-haiku-5-5\s*30\s*30,000\s*3,000\s*\$0\.10/,
  ]);
  await expect(page.getByTestId('usage-days').locator('tbody tr')).toHaveCount(1);
  await expect(page.locator(`[data-day="${when.today}"]`)).toContainText('$0.40');

  await month.selectOption(when.lastMonth);
  await expect(stat(page, 'Checks')).toHaveText('90');
  await expect(page.locator(`[data-day="${when.lastMonthDay}"]`)).toBeVisible();

  // A month folded into its total: no days, the totals stay.
  await month.selectOption(when.oldMonth);
  await expect(stat(page, 'Estimated cost')).toHaveText('$3.00');
  await expect(stat(page, 'Rewrites')).toHaveText('20');
  await expect(page.getByTestId('usage-days')).toHaveCount(0);
  await expect(
    page.getByText('Nib keeps day-by-day detail for this month and the last.'),
  ).toBeVisible();
});

test('checks, accepted and dismissed suggestions are counted as you work; no text is stored', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({
    check: { issues: [TEH, SOME_WORDY], inTokens: 1_200, outTokens: 300 },
  });
  const text = 'I saw teh cat in order to say hello';
  await page.locator('#note').click();
  await page.keyboard.type(text);
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(2);
  const card = page.getByTestId('nib-card');
  const at = async (original: string) => {
    const found = (await underlinesIn(serviceWorker, page, 'note')).find(
      (u) => u.original === original,
    );
    if (!found) throw new Error(`no underline on ${original}`);
    const { box } = found;
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  };

  // Accept "the", then dismiss "in order to".
  let point = await at('teh');
  await page.mouse.move(point.x, point.y);
  await card.getByTestId('nib-card-fix').first().click();
  await expect(page.locator('#note')).toHaveValue('I saw the cat in order to say hello');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(1);
  point = await at('in order to');
  await page.mouse.move(point.x, point.y);
  await card.getByTestId('nib-card-dismiss').click();
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);

  const options = await usagePage(context, extensionId);
  await expect
    .poll(async () => {
      await options.locator('#usage').getByRole('button', { name: 'Refresh' }).click();
      return stat(options, 'Suggestions accepted').textContent();
    })
    .toBe('1');
  await expect(stat(options, 'Suggestions dismissed')).toHaveText('1');
  expect(Number(await stat(options, 'Checks').textContent())).toBeGreaterThanOrEqual(1);
  await expect(options.getByTestId('usage-models').locator('tbody th')).toHaveText([
    'claude-haiku-5-5',
  ]);

  // PRV-04: numbers and model IDs only.
  const stored = await serviceWorker.evaluate(async () =>
    JSON.stringify((await chrome.storage.local.get('nib.usage'))['nib.usage']),
  );
  for (const word of ['saw', 'teh', 'cat', 'order', 'hello']) expect(stored).not.toContain(word);
});
