import {
  type BrowserContext,
  type Page,
  type Worker,
  test as base,
  chromium,
  expect,
} from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { MockScenarioInput } from '../../src/engine/mock';
import { FakeTray, installHost } from './tray';

/**
 * The desktop E2E (docs/PLAN.md task 6b.12). Each test gets:
 * - a helper folder (`NIB_HELPER_HOME`) and a scripted tray listening on it;
 * - Chromium with the desktop E2E build (MockEngine, `nativeMessaging`
 *   required) in a fresh profile, started with the same `NIB_HELPER_HOME`, so
 *   the bridge it starts finds the tray;
 * - `connect()`: Set up (the host manifest in the profile), then Options →
 *   Check again, as you would after installing the helper.
 * Nothing here reaches the network: MockEngine answers every rewrite.
 */
export const EXTENSION_PATH = path.resolve(
  import.meta.dirname,
  '../..',
  '.output/chrome-mv3-e2e-desktop',
);

interface Fixtures {
  /** The helper's folder: its socket (and settings, if Set up saved any). */
  helperHome: string;
  /** Chromium's user data folder; the profile is `Default` in it. */
  userDataDir: string;
  tray: FakeTray;
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  consoleErrors: string[];
  setScenario: (scenario: MockScenarioInput) => Promise<void>;
  /** Mock engine calls so far (method names only). */
  mockCalls: () => Promise<string[]>;
  /** Sets up the helper for this Nib and connects; resolves once the tray has Nib. */
  connect: (options?: { key?: boolean }) => Promise<Page>;
}

const closing = new WeakSet<string[]>();

function record(errors: string[], text: string): void {
  if (!closing.has(errors)) errors.push(text);
}

/** A short folder: a socket path must stay under about 100 bytes. */
async function tempDir(prefix: string): Promise<string> {
  return mkdtemp(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', prefix));
}

/** The options page Chrome opened on install. */
export async function installedOptionsPage(context: BrowserContext): Promise<Page> {
  const find = () => context.pages().find((p) => /\/options\.html(#welcome)?$/.test(p.url()));
  await expect.poll(() => find() !== undefined, { message: 'options page opened' }).toBe(true);
  const page = find() as Page;
  await page.waitForLoadState('domcontentloaded');
  return page;
}

/** Sends a message to the background from an extension page. */
export async function fromExtensionPage<T>(context: BrowserContext, message: object): Promise<T> {
  const page = await installedOptionsPage(context);
  const envelope = await page.evaluate(
    (m) => chrome.runtime.sendMessage<object, { ok: boolean; data?: unknown; code?: string }>(m),
    message,
  );
  if (!envelope.ok) throw new Error(`request failed: ${envelope.code}`);
  return envelope.data as T;
}

/** The mock engine accepts any key; this one never leaves the browser. */
export async function saveKey(context: BrowserContext): Promise<void> {
  await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
}

export const test = base.extend<Fixtures>({
  // Playwright reads fixture dependencies from this destructuring, so it must stay an object pattern.
  // eslint-disable-next-line no-empty-pattern
  consoleErrors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    expect(errors, 'console errors from the extension').toEqual([]);
  },

  // eslint-disable-next-line no-empty-pattern
  helperHome: async ({}, use) => {
    const dir = await tempDir('nibh-');
    await use(dir);
    await rm(dir, { recursive: true, force: true });
  },

  // eslint-disable-next-line no-empty-pattern
  userDataDir: async ({}, use) => {
    const dir = await tempDir('nibp-');
    await use(dir);
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  },

  tray: async ({ helperHome }, use) => {
    const tray = await FakeTray.start(helperHome);
    await use(tray);
    await tray.quit();
  },

  context: async ({ consoleErrors, userDataDir, helperHome, tray }, use) => {
    // The tray runs first, as it does after you log in.
    void tray;
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
      env: { ...process.env, NIB_HELPER_HOME: helperHome },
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
    await context.close().catch(() => undefined);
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

  connect: async ({ context, extensionId, userDataDir, helperHome, tray }, use) => {
    await use(async ({ key = true } = {}) => {
      if (key) await saveKey(context);
      const options = await context.newPage();
      await options.goto(`chrome-extension://${extensionId}/options.html#desktop`);
      const state = options.getByTestId('desktop-state');
      // Nib tried at start-up and found no helper: it says how to set it up (DSK-27).
      await expect(state).toHaveAttribute('data-state', 'not-installed');
      installHost(userDataDir, extensionId, helperHome);
      await options.getByTestId('desktop-check').click();
      await expect(state).toHaveAttribute('data-state', 'connected');
      await tray.waitFor('ready');
      return options;
    });
  },
});

export { expect };
