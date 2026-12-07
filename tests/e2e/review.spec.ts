import { expect, test } from './fixtures';
import { openSite, polish, pressCommand, serveFixtures } from './sites';

/**
 * What the panel shows about a finished rewrite (task 1.9 and PLAN 3.4,
 * step 5): clean-up with "Show raw", fact and formatting warnings, cut-off
 * and empty outputs, and text that is too long to send.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

test('RWR-05, RWR-07: a preface is stripped ("Show raw" shows it); changed facts get a chip; Replace still works', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const raw =
    "Here's a polished version:\n\nI have an apple. They are going to the park at 6 pm on May 3.";
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    raw,
  ]);
  await page.locator('#ta').click();
  await polish(page, serviceWorker);

  const output = page.getByTestId('nib-output');
  await expect(output).toHaveText('I have an apple. They are going to the park at 6 pm on May 3.');
  await expect(page.getByTestId('nib-warning')).toHaveAttribute('data-kind', 'facts');
  await expect(page.getByTestId('nib-warning')).toHaveText(
    'Check the facts: missing 5 pm; new 6 pm',
  );
  await page.getByLabel('Show raw').check();
  await expect(output).toHaveText(raw);
  await page.getByLabel('Show raw').uncheck();

  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('#ta')).toHaveValue(
    'I have an apple. They are going to the park at 6 pm on May 3.',
  );
});

test('RWR-11: rich text gets "Formatting will be simplified"', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'contenteditable',
    ['I have an apple.'],
  );
  await page.locator('#rich p').first().click();
  await polish(page, serviceWorker);
  await expect(page.locator('[data-testid="nib-warning"][data-kind="formatting"]')).toHaveText(
    'Formatting will be simplified',
  );
});

test('RWR-13: a cut-off output is marked Incomplete and Replace stays off until you allow it', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await setScenario({ rewrite: { chunks: ['I have an'], stopReason: 'max_tokens' } });
  await page.locator('#ta').click();
  await polish(page, serviceWorker);
  await expect(page.getByTestId('nib-warning')).toHaveAttribute('data-kind', 'incomplete');
  const replace = page.getByRole('button', { name: 'Replace', exact: true });
  await expect(replace).toBeDisabled();
  await page.getByLabel('Allow Replace anyway').check();
  await expect(replace).toBeEnabled();
});

test('RWR-12: an empty output or a refusal says so, offers Retry and replaces nothing', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    '   ',
  ]);
  const before = await page.locator('#ta').inputValue();
  await page.locator('#ta').click();
  await polish(page, serviceWorker);
  await expect(page.getByTestId('nib-error')).toHaveAttribute('data-code', 'EMPTY');
  await expect(page.getByRole('button', { name: 'Replace', exact: true })).toBeDisabled();

  await setScenario({ rewrite: { chunks: [], error: 'REFUSED' } });
  await page.getByTestId('nib-error').getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('nib-error')).toHaveAttribute('data-code', 'REFUSED');
  await expect(page.getByTestId('nib-error')).toContainText("Couldn't rewrite this text.");
  await expect(page.getByTestId('nib-error').getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(await mockCalls()).toEqual(['rewrite', 'rewrite']);
  await expect(page.locator('#ta')).toHaveValue(before);
});

test('RWR-10: more than 20,000 characters asks you to select a part and sends nothing', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    'x',
  ]);
  await page.locator('#ta').evaluate((el: HTMLTextAreaElement) => {
    el.value = 'word '.repeat(4_001);
  });
  await page.locator('#ta').click();
  await pressCommand(serviceWorker, page);
  await expect(page.getByTestId('nib-too-long')).toBeVisible();
  await expect(page.getByTestId('nib-too-long')).toContainText('20,005 characters');
  // No mode buttons: there is nothing to send.
  await expect(page.getByRole('button', { name: 'Polish' })).toHaveCount(0);
  expect(await mockCalls()).toEqual([]);
  // Never truncated: the field is as it was.
  expect((await page.locator('#ta').inputValue()).length).toBe(20_005);
});
