import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { MockScenarioInput } from '../../src/engine/mock';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, installedOptionsPage } from './fixtures';

/**
 * Fixture sites for content-script tests. `npm run build:fixtures` writes the
 * pages to .output/fixtures; Playwright serves them at https://<host>.nib.test/
 * so they are real https origins (secure contexts, like the sites Nib runs on)
 * without any network access.
 */

export const FIXTURE_DIR = path.resolve(
  import.meta.dirname,
  '../..',
  process.env.NIB_FIXTURE_DIR ?? '.output/fixtures',
);
/** A site the tests enable in Nib. */
export const ENABLED = 'https://site.nib.test';
/** A site that stays off: Nib reaches it only through the hotkey or menu (activeTab). */
export const OTHER = 'https://other.nib.test';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

/**
 * PRV-07: the strict fixture gets a policy like Gmail's and GitHub's. Only the
 * site's own scripts and styles, and Trusted Types for every HTML sink.
 */
export const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join('; ');

const HEADERS: Record<string, Record<string, string>> = {
  '/strict-csp.html': { 'content-security-policy': STRICT_CSP },
};

export async function serveFixtures(context: BrowserContext): Promise<void> {
  await context.route('https://*.nib.test/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const file = path.join(FIXTURE_DIR, path.normalize(decodeURIComponent(pathname)));
    const body = file.startsWith(FIXTURE_DIR) ? await readFile(file).catch(() => null) : null;
    if (!body) {
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: TYPES[path.extname(file)] ?? 'application/octet-stream',
      headers: HEADERS[pathname] ?? {},
      body,
    });
  });
}

/**
 * Grant Nib access to `origin` without a prompt. chrome://extensions
 * pre-approves the site ("Site access → On specific sites"), then Nib's own
 * page asks for it with `permissions.request`, as the popup does; Chrome
 * grants it without showing a dialog. On its own, without enabling the site,
 * this stands in for the one-time `activeTab` grant Chrome gives when you
 * press the hotkey (Playwright can't press extension hotkeys).
 */
export async function grantOrigin(
  context: BrowserContext,
  extensionId: string,
  origin: string,
): Promise<void> {
  // Wait for the tab Chrome opens on install, or it may take over this one.
  const options = await installedOptionsPage(context);
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(([id, pattern]) => chrome.developerPrivate.addHostPermission(id, pattern), [
    extensionId,
    `${origin}/*`,
  ] as const);
  await page.close();
  const granted = await options.evaluate(
    (pattern) => chrome.permissions.request({ origins: [pattern] }),
    `${origin}/*`,
  );
  expect(granted, `access to ${origin}`).toBe(true);
}

/**
 * Allow `pattern` in chrome://extensions ("Site access → On specific sites"),
 * so the prompt Chrome shows when Nib's page asks for it doesn't block a test.
 */
export async function preapprove(
  context: BrowserContext,
  extensionId: string,
  pattern: string,
): Promise<void> {
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(([id, p]) => chrome.developerPrivate.addHostPermission(id, p), [
    extensionId,
    pattern,
  ] as const);
  await page.close();
}

/** Revoke it, as removing the site in chrome://extensions does (EXT-04). */
export async function revokeOrigin(
  context: BrowserContext,
  extensionId: string,
  origin: string,
): Promise<void> {
  await installedOptionsPage(context);
  const page = await context.newPage();
  await page.goto('chrome://extensions');
  await page.evaluate(
    ([id, pattern]) => chrome.developerPrivate.removeHostPermission(id, pattern),
    [extensionId, `${origin}/*`] as const,
  );
  await page.close();
}

/** Send a request from one of Nib's own pages, as the popup and options page do. */
export async function fromExtensionPage<T>(context: BrowserContext, message: object): Promise<T> {
  const page = await installedOptionsPage(context);
  const envelope = await page.evaluate(
    (m) => chrome.runtime.sendMessage<object, { ok: boolean; data?: unknown; code?: string }>(m),
    message,
  );
  if (!envelope.ok) throw new Error(`request failed: ${envelope.code}`);
  return envelope.data as T;
}

/** Grant and enable a site, as the popup's "Enable on this site" does. */
export async function enableSite(
  context: BrowserContext,
  extensionId: string,
  origin: string,
): Promise<void> {
  await grantOrigin(context, extensionId, origin);
  const { enabled } = await fromExtensionPage<{ enabled: boolean }>(context, {
    type: 'site.toggle',
    origin,
    enabled: true,
  });
  expect(enabled).toBe(true);
}

type HookResult = 'opened' | 'injected' | 'popup' | 'failed' | 'shown' | 'none' | null;

/** Press a Nib hotkey on the tab showing `page` (E2E-only hook in the background). */
export async function pressCommand(
  serviceWorker: Worker,
  page: Page,
  name = 'open-panel',
): Promise<HookResult> {
  return serviceWorker.evaluate(
    ([command, url]) =>
      (
        globalThis as unknown as {
          nibTest: { command(n: string, u: string): Promise<HookResult> };
        }
      ).nibTest.command(command, url),
    [name, page.url()] as const,
  );
}

/** Click "Rewrite with Nib" in the context menu of `page`'s top frame. */
export async function clickMenu(serviceWorker: Worker, page: Page): Promise<HookResult> {
  return serviceWorker.evaluate(
    (url) =>
      (globalThis as unknown as { nibTest: { menu(u: string): Promise<HookResult> } }).nibTest.menu(
        url,
      ),
    page.url(),
  );
}

/** True when a Nib content script answers in the tab showing `page`. */
export async function nibRunning(serviceWorker: Worker, page: Page): Promise<boolean> {
  return serviceWorker.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === url);
    if (tab?.id === undefined) return false;
    try {
      const reply: unknown = await chrome.tabs.sendMessage(tab.id, { type: 'nib.ping' });
      return (reply as { pong?: boolean } | undefined)?.pong === true;
    } catch {
      return false;
    }
  }, page.url());
}

/** Open a fixture page on `origin`. */
export async function openFixture(context: BrowserContext, origin: string, name: string) {
  const page = await context.newPage();
  await page.goto(`${origin}/${name}.html`);
  return page;
}

export interface Setup {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
  setScenario: (scenario: MockScenarioInput) => Promise<void>;
}

/** Script the mock, save a key, enable the fixture site and open `fixture` with Nib running. */
export async function openSite(
  { context, extensionId, serviceWorker, setScenario }: Setup,
  fixture: string,
  chunks: string[],
): Promise<Page> {
  await setScenario({ rewrite: { chunks } });
  await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
  await enableSite(context, extensionId, ENABLED);
  const page = await openFixture(context, ENABLED, fixture);
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  return page;
}

/** Open the panel from the field that has focus and run Polish to the end. */
export async function polish(page: Page, serviceWorker: Worker): Promise<void> {
  await pressCommand(serviceWorker, page);
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-panel')).toHaveAttribute('data-phase', 'done');
}

export interface FrameResult<T> {
  frameId: number;
  result?: T;
  /** The error the hook threw in that frame. */
  error?: string;
}

/**
 * Call `op` on the content script's E2E hook (src/content/test-hook.ts) in
 * every frame of `page` that runs Nib.
 */
export async function contentHook<T>(
  serviceWorker: Worker,
  page: Page,
  op: string,
  ...args: unknown[]
): Promise<FrameResult<T>[]> {
  const results = await serviceWorker.evaluate(
    ([url, name, values]) =>
      (
        globalThis as unknown as {
          nibTest: { content(u: string, o: string, ...a: unknown[]): Promise<unknown[]> };
        }
      ).nibTest.content(url, name, ...values),
    [page.url(), op, args] as const,
  );
  return results as FrameResult<T>[];
}

/** `contentHook` in one frame (0 is the top frame). Throws what the hook threw there. */
export async function frameHook<T>(
  serviceWorker: Worker,
  page: Page,
  frameId: number,
  op: string,
  ...args: unknown[]
): Promise<T> {
  const results = await contentHook<T>(serviceWorker, page, op, ...args);
  const answer = results.find((r) => r.frameId === frameId);
  if (!answer) throw new Error(`no answer from frame ${frameId} for ${op}`);
  if (answer.error !== undefined) throw new Error(answer.error);
  return answer.result as T;
}

/** `contentHook` in the top frame only. */
export function topHook<T>(
  serviceWorker: Worker,
  page: Page,
  op: string,
  ...args: unknown[]
): Promise<T> {
  return frameHook<T>(serviceWorker, page, 0, op, ...args);
}
