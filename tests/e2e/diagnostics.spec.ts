import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { stopServiceWorker } from './helpers';
import { TEH, typeAndWait } from './live-helpers';
import { fromExtensionPage, openSite, serveFixtures } from './sites';

/**
 * The diagnostics page (docs/PLAN.md task 4.7): the last events, metadata
 * only, with "Copy diagnostics" for bug reports (PRV-04).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const KEY = 'sk-ant-api03-e2e-mock-key';
const SENTENCE = 'Remember to buy teh milk for Bluebird';

async function diagnosticsPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#diagnostics`);
  await expect(page.getByRole('heading', { name: 'Diagnostics' })).toBeVisible();
  return page;
}

test('PRV-04: Copy diagnostics copies events and switches, never the text or the key', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH], inTokens: 900, outTokens: 120 } });
  await typeAndWait(page, '#note', SENTENCE, 'issues');

  const options = await diagnosticsPage(context, extensionId);
  // Chrome grants no clipboard-read permission to an extension page under test:
  // keep what the page writes instead.
  await options.evaluate(() => {
    navigator.clipboard.writeText = (text: string) => {
      (globalThis as { copied?: string }).copied = text;
      return Promise.resolve();
    };
  });
  const rows = options.getByTestId('diag-list').locator('tbody tr');
  await expect(rows.filter({ hasText: 'engine.request' }).first()).toContainText('kind=check');
  await options.getByRole('button', { name: 'Copy diagnostics' }).click();
  await expect(options.getByTestId('diag-result')).toHaveText(
    'Copied. Paste it into your bug report.',
  );
  const report = await options.evaluate(() => (globalThis as { copied?: string }).copied ?? '');
  expect(report).toMatch(/^Nib diagnostics\n/);
  expect(report).toContain('API key: ');
  expect(report).toContain('sites: 1 (1 checking as you type)');
  expect(report).toMatch(/engine\.request model=claude-haiku-5-5 kind=check .*inTokens=900/);
  for (const secret of [KEY, 'sk-ant', 'Remember', 'milk', 'Bluebird']) {
    expect(report).not.toContain(secret);
  }
  // The page shows the same events: no text there either.
  expect(await options.getByTestId('diag-list').textContent()).not.toMatch(/milk|sk-ant/);

  await options.getByRole('button', { name: 'Clear' }).click();
  await expect(options.getByTestId('diag-empty')).toBeVisible();
});

test('EXT-01: the events outlive a service worker restart', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await fromExtensionPage(context, {
    type: 'diag.event',
    event: 'diag',
    meta: { kind: 'before-restart', count: 7 },
  });
  // Saved a moment after it is written.
  await expect
    .poll(() =>
      serviceWorker.evaluate(async () =>
        JSON.stringify((await chrome.storage.session.get('nib.diagnostics'))['nib.diagnostics']),
      ),
    )
    .toContain('before-restart');
  await stopServiceWorker(context, extensionId);

  const options = await diagnosticsPage(context, extensionId);
  await expect(
    options.getByTestId('diag-list').locator('tr', { hasText: 'kind=before-restart' }),
  ).toContainText('count=7');
});
