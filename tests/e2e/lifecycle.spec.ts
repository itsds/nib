import { type BrowserContext, type Worker, chromium } from '@playwright/test';
import { EXTENSION_PATH, expect, test } from './fixtures';
import {
  ENABLED,
  enableSite,
  fromExtensionPage,
  nibRunning,
  openFixture,
  openSite,
  pressCommand,
  revokeOrigin,
  serveFixtures,
} from './sites';

/**
 * Nib's life in Chrome: the service worker stops when idle (EXT-01), Nib is
 * reloaded or updated with tabs open (EXT-02), the browser restarts (EXT-03)
 * and a site's access is removed in chrome://extensions (EXT-04).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/**
 * Stop Nib's service worker, as Chrome does after about 30 idle seconds.
 * DevTools' own command doesn't reach extension workers, so this uses the
 * Stop button on chrome://serviceworker-internals.
 */
async function stopServiceWorker(context: BrowserContext, extensionId: string): Promise<void> {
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

/** A global set in the worker's memory: gone once the worker has restarted. */
function markWorker(worker: Worker): Promise<void> {
  return worker.evaluate(() => {
    (globalThis as { e2eMarker?: boolean }).e2eMarker = true;
  });
}

function hasMarker(worker: Worker): Promise<boolean> {
  return worker.evaluate(() => (globalThis as { e2eMarker?: boolean }).e2eMarker === true);
}

test('EXT-01: after Chrome stops the idle service worker, the hotkey and a rewrite still work', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const rewrite = 'I have an apple.';
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    rewrite,
  ]);
  await markWorker(serviceWorker);
  await stopServiceWorker(context, extensionId);

  // Any event wakes it again; here a message from Nib's own page.
  await fromExtensionPage(context, { type: 'key.status' });
  expect(await hasMarker(serviceWorker)).toBe(false);

  // The key, the enabled site and the content script in the open tab all
  // carried over: nothing important lived only in the old worker's memory.
  const field = page.locator('#ta');
  await field.click();
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-output')).toHaveText(rewrite);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(field).toHaveValue(rewrite);
  expect(await mockCalls()).toEqual(['rewrite']);
});

/**
 * Press "Reload" in chrome://extensions, as you do after `npm run build`; an
 * update from the store does the same. Chrome keeps an unpacked extension
 * on only in developer mode, which is how you load Nib.
 */
async function reloadNib(context: BrowserContext, extensionId: string, old: Worker) {
  const extensions = await context.newPage();
  await extensions.goto('chrome://extensions');
  await extensions.evaluate(async (id) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.reload(id, { failQuietly: true });
  }, extensionId);
  await extensions.close();
  await expect.poll(() => context.serviceWorkers().some((w) => w !== old)).toBe(true);
  return context.serviceWorkers().find((w) => w !== old) as Worker;
}

test('EXT-02: reloading Nib with a tab open removes the old panel quietly and starts Nib again in that tab', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', [
    'I have an apple.',
  ]);
  await page.locator('#ta').click();
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await expect(page.getByTestId('nib-panel')).toBeVisible();

  const worker = await reloadNib(context, extensionId, serviceWorker);

  // The old copy took its panel away; the new one was injected on update.
  await expect(page.getByTestId('nib-panel')).toHaveCount(0);
  await expect.poll(() => nibRunning(worker, page)).toBe(true);
  await page.locator('#ta').click();
  expect(await pressCommand(worker, page)).toBe('opened');
  await expect(page.getByTestId('nib-panel')).toHaveCount(1);
  await expect(page.locator('nib-root')).toHaveCount(1);
});

// This test launches its own browser twice, so it takes no fixtures.
// eslint-disable-next-line no-empty-pattern
test('EXT-03: after a browser restart the enabled site and the key are still there', async ({}, testInfo) => {
  const profile = testInfo.outputPath('profile');
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
  const workerOf = async (context: BrowserContext) =>
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));

  const first = await launch();
  try {
    await serveFixtures(first);
    const worker = await workerOf(first);
    const extensionId = new URL(worker.url()).host;
    await fromExtensionPage(first, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
    await enableSite(first, extensionId, ENABLED);
  } finally {
    await first.close();
  }

  const second = await launch();
  try {
    await serveFixtures(second);
    const worker = await workerOf(second);
    const page = await openFixture(second, ENABLED, 'textarea');
    // The content script registration survived: Nib starts on its own.
    await expect.poll(() => nibRunning(worker, page)).toBe(true);
    const status = await worker.evaluate(async () => {
      const stored = await chrome.storage.local.get(['nib.settings', 'nib.secret.apiKey']);
      return {
        sites: Object.keys((stored['nib.settings'] as { sites: object }).sites),
        hasKey: typeof stored['nib.secret.apiKey'] === 'string',
      };
    });
    expect(status.sites).toContain(ENABLED);
    expect(status.hasKey).toBe(true);
  } finally {
    await second.close();
  }
});

test('EXT-04: removing a site in chrome://extensions turns Nib off there at once', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  expect(await nibRunning(serviceWorker, page)).toBe(true);

  await revokeOrigin(context, extensionId, ENABLED);

  // The site leaves your list, and the open tab loses Nib without a reload.
  await expect
    .poll(() =>
      serviceWorker.evaluate(async () => {
        const stored = (await chrome.storage.local.get('nib.settings'))['nib.settings'] as {
          sites: object;
        };
        return Object.keys(stored.sites);
      }),
    )
    .not.toContain(ENABLED);
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(false);
  // And it doesn't come back on the next visit.
  await page.reload();
  expect(await nibRunning(serviceWorker, page)).toBe(false);
});
