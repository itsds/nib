import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EXTENSION_PATH, expect, test } from './fixtures';
import { clickTest, storedEntries, typeKey } from './helpers';
import {
  ENABLED,
  enableSite,
  fromExtensionPage,
  nibRunning,
  openFixture,
  serveFixtures,
} from './sites';

const KEY = 'sk-ant-api03-e2e-secret-key-ABCDEF123456';
const WEB_PAGE = 'http://nib-fixture.test/';

test.describe('privacy and message safety', () => {
  test('PRV-03: the saved key never comes back to the page and is stored in one place only', async ({
    serviceWorker,
    openOptions,
  }) => {
    const page = await openOptions();
    await typeKey(page, KEY);
    await clickTest(page);
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'valid');

    // Not in the DOM, not in the field, not in any answer the page can ask for.
    expect(await page.content()).not.toContain(KEY);
    await expect(page.getByLabel('API key', { exact: true })).toHaveValue('');
    const status = await page.evaluate((): Promise<unknown> =>
      chrome.runtime.sendMessage({ type: 'key.status' }),
    );
    expect(status).toEqual({ ok: true, data: { state: 'valid' } });
    const tested = await page.evaluate((): Promise<unknown> =>
      chrome.runtime.sendMessage({ type: 'key.test' }),
    );
    expect(JSON.stringify(tested)).not.toContain(KEY);

    // Stored only under the secret key; never in settings, status or the mock's call log.
    const entries = await storedEntries(serviceWorker);
    const holding = Object.entries(entries)
      .filter(([, value]) => value.includes(KEY))
      .map(([key]) => key);
    expect(holding).toEqual(['nib.secret.apiKey']);
  });

  test("PRV-03: content scripts can't read Nib's storage (TRUSTED_CONTEXTS); they get settings by message", async ({
    context,
    extensionId,
    serviceWorker,
  }) => {
    await serveFixtures(context);
    await fromExtensionPage(context, { type: 'key.set', apiKey: KEY });
    await enableSite(context, extensionId, ENABLED);
    const page = await openFixture(context, ENABLED, 'textarea');
    await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);

    // A script in the content scripts' world of that tab, as Nib's own runs.
    const result = await serviceWorker.evaluate(async (url) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab?.id ?? -1 },
        func: async () => {
          let storage: string;
          try {
            await chrome.storage.local.get(null);
            storage = 'read';
          } catch {
            storage = 'blocked';
          }
          const config: unknown = await chrome.runtime.sendMessage({ type: 'content.config' });
          return { storage, config: JSON.stringify(config) };
        },
      });
      return frame?.result as { storage: string; config: string };
    }, page.url());
    expect(result.storage).toBe('blocked');
    expect(result.config).toContain('"siteEnabled":true');
    expect(result.config).not.toContain(KEY);
  });

  test('PRV-06: a web page cannot reach Nib, and its postMessage is ignored', async ({
    context,
    extensionId,
    openOptions,
  }) => {
    const options = await openOptions();
    await typeKey(options, KEY);
    await clickTest(options);
    await expect(options.getByTestId('key-state')).toHaveAttribute('data-state', 'valid');

    await context.route(`${WEB_PAGE}**`, (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Fixture</title><textarea>Hello</textarea>',
      }),
    );
    const web = await context.newPage();
    await web.goto(WEB_PAGE);
    const outcome = await web.evaluate(async (id) => {
      window.postMessage({ type: 'key.clear' }, '*');
      window.postMessage({ type: 'key.set', apiKey: 'sk-ant-attacker-key-000' }, '*');
      const runtime = (globalThis as { chrome?: { runtime?: { sendMessage?: unknown } } }).chrome
        ?.runtime;
      if (typeof runtime?.sendMessage !== 'function') return 'no runtime';
      try {
        await (runtime.sendMessage as (id: string, m: unknown) => Promise<unknown>)(id, {
          type: 'key.clear',
        });
        return 'sent';
      } catch {
        return 'refused';
      }
    }, extensionId);
    expect(outcome).not.toBe('sent');

    await options.reload();
    await expect(options.getByTestId('key-state')).toHaveAttribute('data-state', 'valid');
  });

  test("PRV-06: malformed messages from Nib's own pages are refused", async ({ openOptions }) => {
    const page = await openOptions();
    const replies = await page.evaluate(async () =>
      Promise.all([
        chrome.runtime.sendMessage({ type: 'no.such.type' }),
        chrome.runtime.sendMessage({ type: 'key.set', apiKey: 42 }),
        chrome.runtime.sendMessage('key.clear'),
        chrome.runtime.sendMessage(null),
      ]),
    );
    expect(replies).toEqual(Array(4).fill({ ok: false, code: 'BAD_REQUEST' }));
  });

  test('PRV-06: the built manifest exposes Nib to no web page or other extension', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf8'),
    ) as Record<string, unknown>;
    expect(manifest).not.toHaveProperty('externally_connectable');
    expect(manifest).not.toHaveProperty('web_accessible_resources');
    expect(manifest).not.toHaveProperty('content_scripts');
  });
});
