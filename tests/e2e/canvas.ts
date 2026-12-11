import type { BrowserContext, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { FIXTURE_DIR } from './sites';

/**
 * The canvas-editor fixture (tests/fixtures/canvas-editor.html) for the
 * clipboard workflow (Phase 6d), in Chrome and in Firefox. Google Docs can't
 * load in CI, so Playwright answers its address with the fixture: Nib sees
 * a real `docs.google.com/document/…` page, and nothing reaches the network.
 */

export const DOCS = 'https://docs.google.com';
export const DOC_URL = `${DOCS}/document/d/nib-e2e/edit`;
/** What the fixture's document says when it opens. */
export const DOC_TEXT = 'i has a apple. Teh meeting is tomorow.';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

/** Answer every docs.google.com request locally: the document page and its assets. */
export async function serveCanvasEditor(context: BrowserContext): Promise<void> {
  await context.route(`${DOCS}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const asset = /\/assets\/([\w.-]+)$/.exec(pathname)?.[1];
    const file = asset
      ? path.join(FIXTURE_DIR, 'assets', asset)
      : /^\/document\/d\/[\w-]+\/edit$/.test(pathname)
        ? path.join(FIXTURE_DIR, 'canvas-editor.html')
        : null;
    const body = file ? await readFile(file).catch(() => null) : null;
    if (!file || !body) {
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: TYPES[path.extname(file)] ?? 'application/octet-stream',
      body,
    });
  });
}

/** The document's text, as the editor keeps it (never read by Nib). */
export async function docText(page: Page): Promise<string> {
  return (await page.locator('#model').textContent()) ?? '';
}

/** The editor's selection and how many pastes it took. */
export async function docState(
  page: Page,
): Promise<{ start: string; end: string; pastes: string }> {
  return page.locator('#model').evaluate((el: HTMLElement) => ({
    start: el.dataset.start ?? '',
    end: el.dataset.end ?? '',
    pastes: el.dataset.pastes ?? '',
  }));
}

/** Clipboard, input and key events that reached the page's document from outside the editor (CLP-10). */
export async function pageEvents(page: Page): Promise<Record<string, number>> {
  return JSON.parse((await page.locator('#events').textContent()) ?? '{}') as Record<
    string,
    number
  >;
}

export const NO_PAGE_EVENTS = { paste: 0, copy: 0, cut: 0, beforeinput: 0, input: 0, keydown: 0 };

/** Click into the document, select all of it and copy it with the keyboard. */
export async function copyAll(page: Page): Promise<void> {
  await page.locator('#page').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('ControlOrMeta+C');
}

/** Where focus is: the editor's hidden input frame, or something else. */
export async function focusedId(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.id ?? null);
}
