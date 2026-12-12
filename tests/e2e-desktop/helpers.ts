import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect } from './fixtures';

/**
 * The Options tab Nib opened, or brought forward, at `section`: its heading
 * has focus (task 5.5). A tab already open is reused, so look in every tab.
 */
export async function optionsAt(context: BrowserContext, section: string): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(
      async () => {
        for (const page of context.pages()) {
          if (!/\/options\.html/.test(page.url())) continue;
          const focused = await page
            .evaluate((id) => document.activeElement?.id === id, `${section}-heading`)
            .catch(() => false);
          if (focused) {
            found = page;
            return true;
          }
        }
        return false;
      },
      { message: `Options open at ${section}, its heading focused` },
    )
    .toBe(true);
  return found as Page;
}

/** Spend already recorded for today, as the budget stores it (numbers only). */
export async function spentToday(serviceWorker: Worker, usd: number): Promise<void> {
  await serviceWorker.evaluate(async (amount) => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await chrome.storage.local.set({
      'nib.usage': { days: { [day]: { usd: amount, requests: 1, inTokens: 0, outTokens: 0 } } },
    });
  }, usd);
}

/** Options → Budget: caps in dollars, and the hard stop. */
export async function setBudget(
  options: Page,
  caps: { daily: string; monthly: string; hardStop: boolean },
): Promise<void> {
  await options.getByRole('heading', { name: 'Budget' }).scrollIntoViewIfNeeded();
  await options.getByRole('checkbox', { name: /^Hard stop/ }).setChecked(caps.hardStop);
  await options.getByLabel('Daily cap ($)').fill(caps.daily);
  await options.getByLabel('Monthly cap ($)').fill(caps.monthly);
  await options.getByRole('button', { name: 'Save budget' }).click();
  await expect(options.getByTestId('budget-result')).toHaveText('Budget saved.');
}

/** Stops Nib's service worker, as Chrome does when it is idle. */
export async function stopServiceWorker(
  context: BrowserContext,
  extensionId: string,
): Promise<void> {
  const internals = await context.newPage();
  await internals.goto('chrome://serviceworker-internals/');
  const registration = internals.locator('.serviceworker-registration', {
    hasText: `chrome-extension://${extensionId}/`,
  });
  await expect(registration).toContainText('Running Status: RUNNING');
  await registration.getByRole('button', { name: 'Stop' }).click();
  await expect(registration).toContainText('Running Status: STOPPED');
  await internals.close();
}
