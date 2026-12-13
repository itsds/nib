import {
  type BrowserContext,
  type Page,
  type Worker,
  test as base,
  chromium,
  expect,
} from '@playwright/test';
import path from 'node:path';
import type { MockScenarioInput } from '../../src/engine/mock';
import { type FakeLanguageTool, startFakeLanguageTool } from './languagetool-server';

/**
 * Loads the E2E build (`npm run build:e2e`, which uses MockEngine) into a
 * fresh persistent Chromium profile per test. Nothing here reaches the
 * network: the mock engine answers every request (docs/TESTING.md section 4).
 */
export const EXTENSION_PATH = path.resolve(
  import.meta.dirname,
  '../..',
  // The long soak run (task 5.2) loads a copy, so builds made meanwhile don't change it.
  process.env.NIB_EXTENSION_DIR ?? '.output/chrome-mv3-e2e',
);

interface Fixtures {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  /** Errors logged by the extension's pages and service worker during the test. */
  consoleErrors: string[];
  /** Script the mock engine for the rest of the test. */
  setScenario: (scenario: MockScenarioInput) => Promise<void>;
  /** Mock engine calls so far (method names only; the mock records no text). */
  mockCalls: () => Promise<string[]>;
  /** Open the options page in a new tab. */
  openOptions: () => Promise<Page>;
  /**
   * A fake LanguageTool server on 127.0.0.1 for this test (Phase 6c). It
   * starts only for the tests that use it.
   */
  languageTool: FakeLanguageTool;
}

/** The options page Chrome opened on install (NET-01). */
export async function installedOptionsPage(context: BrowserContext): Promise<Page> {
  // First-run setup is the options page with `#welcome` (task 4.1).
  const find = () => context.pages().find((p) => /\/options\.html(#welcome)?$/.test(p.url()));
  await expect
    .poll(() => find() !== undefined, { message: 'options page opened on install' })
    .toBe(true);
  const page = find() as Page;
  await page.waitForLoadState('domcontentloaded');
  return page;
}

/**
 * Error lists whose browser is closing. Requests still in flight when a test
 * ends fail with "The browser is shutting down": not Nib's errors.
 */
const closing = new WeakSet<string[]>();

function record(errors: string[], text: string): void {
  if (!closing.has(errors)) errors.push(text);
}

export const test = base.extend<Fixtures>({
  // Every test fails if an extension page or the service worker logs an error.
  // Playwright reads fixture dependencies from this destructuring, so it must stay an object pattern.
  // eslint-disable-next-line no-empty-pattern
  consoleErrors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    expect(errors, 'console errors from the extension').toEqual([]);
  },

  // `test.use({ deviceScaleFactor: 2 })` gives sharp pictures (usage-shots.spec.ts); unset, it's 1.
  context: async ({ consoleErrors, deviceScaleFactor }, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
      ...(deviceScaleFactor ? { deviceScaleFactor } : {}),
    });
    const watch = (page: Page) => {
      page.on('console', (msg) => {
        if (msg.type() === 'error') record(consoleErrors, `${page.url()}: ${msg.text()}`);
      });
      page.on('pageerror', (error) => record(consoleErrors, `${page.url()}: ${error.message}`));
    };
    context.pages().forEach(watch);
    context.on('page', watch);
    await use(context);
    closing.add(consoleErrors);
    await context.close();
  },

  serviceWorker: async ({ context, consoleErrors }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    worker.on('console', (msg) => {
      if (msg.type() === 'error') record(consoleErrors, `service worker: ${msg.text()}`);
    });
    await use(worker);
  },

  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },

  setScenario: async ({ serviceWorker }, use) => {
    await use(async (scenario) => {
      await serviceWorker.evaluate(
        (value) => chrome.storage.local.set({ 'nib.mock.scenario': value }),
        scenario,
      );
    });
  },

  mockCalls: async ({ serviceWorker }, use) => {
    await use(async () =>
      serviceWorker.evaluate(async () => {
        const stored = (await chrome.storage.local.get('nib.mock.calls'))['nib.mock.calls'];
        return Array.isArray(stored) ? stored.map((c: { method: string }) => c.method) : [];
      }),
    );
  },

  openOptions: async ({ context, extensionId }, use) => {
    await use(async () => {
      // Wait for the tab Chrome opens on install first, or it may take over this one.
      await installedOptionsPage(context);
      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/options.html`);
      return page;
    });
  },

  // Playwright reads fixture dependencies from this destructuring, so it must stay an object pattern.
  // eslint-disable-next-line no-empty-pattern
  languageTool: async ({}, use) => {
    const server = await startFakeLanguageTool();
    await use(server);
    await server.close();
  },
});

export { expect };
