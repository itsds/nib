import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openSite, serveFixtures } from './sites';

/**
 * FLD-20 (task 2.13): Grammarly or another checker on the page gets a
 * one-time notice, found from the DOM alone, and Nib keeps working. The
 * tests mark the page the way Grammarly does: an attribute on <body>.
 */

const NOTICE = /Grammarly is also checking this page/;

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const markAsGrammarly = (page: Page) =>
  page.evaluate(() => document.body.setAttribute('data-new-gr-c-s-check-loaded', '14.1'));

test('FLD-20: Grammarly on the page gets a notice once; Nib keeps working', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await markAsGrammarly(page);
  await page.locator('#ta').click();
  await expect(page.getByTestId('nib-toast')).toHaveText(NOTICE);
  await expect(page.getByTestId('nib-badge')).toBeVisible();

  // Once, ever: another page with Grammarly gets no notice.
  const other = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'contenteditable',
    [],
  );
  await markAsGrammarly(other);
  await other.locator('#plain').click();
  await expect(other.getByTestId('nib-badge')).toBeVisible();
  // Past the second look.
  await other.waitForTimeout(2_000);
  await expect(other.getByTestId('nib-toast')).toHaveCount(0);
});

test('FLD-20: a checker that marks the page just after you focus a field is noticed on the second look', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await page.locator('#ta').click();
  await expect(page.getByTestId('nib-badge')).toBeVisible();
  await expect(page.getByTestId('nib-toast')).toHaveCount(0);
  await page.evaluate(() =>
    document.body.append(document.createElement('grammarly-desktop-integration')),
  );
  await expect(page.getByTestId('nib-toast')).toHaveText(NOTICE, { timeout: 4_000 });
});

test('FLD-20: no checker, no notice', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await page.locator('#ta').click();
  await expect(page.getByTestId('nib-badge')).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(page.getByTestId('nib-toast')).toHaveCount(0);
});
