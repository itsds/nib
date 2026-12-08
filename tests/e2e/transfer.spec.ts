import { type BrowserContext, type Page, chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { EXTENSION_PATH, expect, test } from './fixtures';
import { storedSettings } from './live-helpers';
import {
  ENABLED,
  enableSite,
  fromExtensionPage,
  nibRunning,
  openFixture,
  preapprove,
  serveFixtures,
} from './sites';

/**
 * Export and import of settings (docs/PLAN.md task 4.8): the key only when
 * ticked, a second Chrome profile set up from the file (EXT-06), and
 * invalid files refused with nothing changed.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const KEY = 'sk-ant-api03-e2e-mock-key';
const STYLE = 'Short sentences. No exclamation marks.';

async function transferPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#transfer`);
  await expect(page.getByRole('heading', { name: 'Back up and move settings' })).toBeVisible();
  return page;
}

async function exported(page: Page, includeKey: boolean): Promise<string> {
  const box = page.getByRole('checkbox', { name: /^Include my API key/ });
  await (includeKey ? box.check() : box.uncheck());
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export settings' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^nib-settings-\d{4}-\d{2}-\d{2}\.json$/);
  return readFile(await file.path(), 'utf8');
}

test('EXT-06: settings exported from one Chrome profile set up another, key and site included', async ({
  context,
  extensionId,
  serviceWorker,
}, testInfo) => {
  await fromExtensionPage(context, { type: 'key.set', apiKey: KEY });
  await enableSite(context, extensionId, ENABLED);
  await serviceWorker.evaluate(async (style) => {
    const stored = (await chrome.storage.local.get('nib.settings'))['nib.settings'] as Record<
      string,
      unknown
    >;
    await chrome.storage.local.set({
      'nib.settings': {
        ...stored,
        dictionary: ['Kubernetes', 'Anthropic'],
        styleProfile: style,
        dialect: 'en-GB',
        budget: { dailyUsd: 2, monthlyUsd: 25, hardStop: false },
      },
    });
  }, STYLE);

  const page = await transferPage(context, extensionId);
  const withoutKey = await exported(page, false);
  await expect(page.getByTestId('transfer-result')).toHaveText('Exported without your API key.');
  expect(withoutKey).not.toContain('sk-ant');
  const withKey = await exported(page, true);
  await expect(page.getByTestId('transfer-result')).toHaveText(
    'Exported with your API key. Keep the file private.',
  );
  expect(JSON.parse(withKey)).toMatchObject({ format: 'nib-settings', apiKey: KEY });

  // A second profile: a separate install with nothing in it.
  const other = await chromium.launchPersistentContext(testInfo.outputPath('profile-b'), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    await serveFixtures(other);
    const worker = other.serviceWorkers()[0] ?? (await other.waitForEvent('serviceworker'));
    const otherId = new URL(worker.url()).host;
    expect(await fromExtensionPage(other, { type: 'key.status' })).toEqual({ state: 'missing' });
    // Chrome's prompt for the site is answered in advance.
    await preapprove(other, otherId, `${ENABLED}/*`);

    const options = await transferPage(other, otherId);
    await options.getByTestId('settings-file').setInputFiles({
      name: 'nib-settings.json',
      mimeType: 'application/json',
      buffer: Buffer.from(withKey),
    });
    const preview = options.getByTestId('import-preview');
    await expect(preview).toContainText('1 site: site.nib.test');
    await expect(preview).toContainText('2 dictionary entries');
    await expect(preview).toContainText(`a style profile (${STYLE.length} characters)`);
    await expect(preview).toContainText('a budget of $2.00 a day, $25.00 a month');
    await expect(preview).toContainText('an API key');
    await options.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(options.getByTestId('transfer-result')).toHaveText(
      'Imported. Nib checks on 1 site. Your API key was imported: test it under Anthropic API key.',
    );

    expect(await storedSettings(worker)).toMatchObject({
      onboarded: true,
      dialect: 'en-GB',
      dictionary: ['Kubernetes', 'Anthropic'],
      styleProfile: STYLE,
      budget: { dailyUsd: 2, monthlyUsd: 25, hardStop: false },
      sites: { [ENABLED]: { live: true, formality: 'neutral' } },
    });
    expect(await fromExtensionPage(other, { type: 'key.status' })).toEqual({ state: 'unknown' });
    const site = await openFixture(other, ENABLED, 'textarea');
    await expect.poll(() => nibRunning(worker, site)).toBe(true);
  } finally {
    await other.close();
  }
});

test('import refuses an invalid or newer file and changes nothing', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await transferPage(context, extensionId);
  const valid = JSON.parse(await exported(page, false)) as {
    settings: Record<string, unknown>;
  };
  const before = await storedSettings(serviceWorker);
  expect(before).toBeDefined();
  const choose = (name: string, text: string) =>
    page.getByTestId('settings-file').setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });

  await choose('notes.json', '{"hello": "world"}');
  await expect(page.getByTestId('transfer-result')).toHaveText(
    "This isn't a Nib settings file. Nothing was changed.",
  );
  await expect(page.getByTestId('import-preview')).toHaveCount(0);

  await choose(
    'newer.json',
    JSON.stringify({ ...valid, settings: { ...valid.settings, schemaVersion: 99 } }),
  );
  await expect(page.getByTestId('transfer-result')).toContainText(
    'This file comes from a newer version of Nib.',
  );

  await choose(
    'broken.json',
    JSON.stringify({
      ...valid,
      settings: { ...valid.settings, budget: { dailyUsd: -1, monthlyUsd: 10, hardStop: true } },
    }),
  );
  await expect(page.getByTestId('transfer-result')).toContainText(
    'This settings file has problems, so nothing was changed:',
  );
  await expect(page.getByTestId('transfer-result')).toContainText('settings.budget.dailyUsd');
  await expect(page.getByTestId('import-preview')).toHaveCount(0);
  expect(await storedSettings(serviceWorker)).toEqual(before);
});
