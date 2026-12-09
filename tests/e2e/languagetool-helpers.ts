import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { CheckEngine } from '../../src/shared/engine-settings';
import { expect, installedOptionsPage } from './fixtures';
import type { FakeLanguageTool } from './languagetool-server';
import {
  ENABLED,
  enableSite,
  fromExtensionPage,
  grantOrigin,
  nibRunning,
  openFixture,
} from './sites';

/**
 * Helpers for the LanguageTool specs (Phase 6c). The fake server
 * (./languagetool-server.ts) listens on 127.0.0.1; Chrome's access to it
 * is granted the way a site's is, without a prompt.
 */

/** The fake server's host. Chrome's access pattern has no port: `http://127.0.0.1/*`. */
export const LOOPBACK = 'http://127.0.0.1';
export const LOOPBACK_PATTERN = `${LOOPBACK}/*`;

export interface LanguageToolSetup {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
  languageTool: FakeLanguageTool;
}

/** Choose the engine and server in the stored settings, as Options does once Chrome gave access. */
export async function setEngine(
  context: BrowserContext,
  check: CheckEngine,
  languageToolUrl: string,
): Promise<void> {
  const options = await installedOptionsPage(context);
  await options.evaluate(
    async ([engine, url]) => {
      const key = 'nib.settings';
      const stored = (await chrome.storage.local.get(key))[key] as
        Record<string, unknown> | undefined;
      if (!stored) throw new Error('no settings stored yet');
      await chrome.storage.local.set({
        [key]: { ...stored, engine: { check: engine, languageToolUrl: url } },
      });
    },
    [check, languageToolUrl] as const,
  );
}

/**
 * Enable the fixture site and open `fixture` with live checks on your
 * LanguageTool server (or hybrid). No API key unless `key` is set (LTE-01).
 */
export async function openWithLanguageTool(
  { context, extensionId, serviceWorker, languageTool }: LanguageToolSetup,
  fixture: string,
  options: { engine?: 'languagetool' | 'hybrid'; key?: boolean; access?: boolean } = {},
): Promise<Page> {
  if (options.key) {
    await fromExtensionPage(context, { type: 'key.set', apiKey: 'sk-ant-api03-e2e-mock-key' });
  }
  await enableSite(context, extensionId, ENABLED);
  // Without access, nothing is pre-approved: Chrome would have to ask you.
  if (options.access ?? true) await grantOrigin(context, extensionId, LOOPBACK);
  await setEngine(context, options.engine ?? 'languagetool', languageTool.url);
  const page = await openFixture(context, ENABLED, fixture);
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
  return page;
}

/** Whether Chrome lets Nib reach the fake server now. */
export async function hasServerAccess(serviceWorker: Worker): Promise<boolean> {
  return serviceWorker.evaluate(
    (pattern) => chrome.permissions.contains({ origins: [pattern] }),
    LOOPBACK_PATTERN,
  );
}

/** The texts the fake server was sent, newest last. */
export function sentTexts(languageTool: FakeLanguageTool): string[] {
  return languageTool.requests.map((r) => r.text);
}

/** Open Options at the Checking engine section. */
export async function engineSection(context: BrowserContext, extensionId: string): Promise<Page> {
  await installedOptionsPage(context);
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#engine`);
  // Focus moves to the heading even in a tab Chrome hasn't brought to the front.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id), {
      message: 'Options open at Checking engine, its heading focused',
    })
    .toBe('engine-heading');
  return page;
}
