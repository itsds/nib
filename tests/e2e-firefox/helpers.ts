import type { BrowserContext, Locator, Page, Worker } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import type { CheckEngine } from '../../src/shared/engine-settings';
import { underlinesIn } from '../e2e/live-helpers';
import { ENABLED, nibRunning, openFixture } from '../e2e/sites';
import { type Nib, expect } from './fixtures';

/**
 * Helpers for the Firefox E2E. What Chrome's tests do on chrome://extensions
 * or Nib's options page, these do through the debugger (fixtures.ts): access
 * is given as about:addons gives it, and requests go to the background as
 * the options page sends them.
 */

export const MOCK_KEY = 'sk-ant-api03-e2e-mock-key';
/** The fake LanguageTool server's host; the access pattern has no port. */
export const LOOPBACK_PATTERN = 'http://127.0.0.1/*';

export interface FirefoxSetup {
  context: BrowserContext;
  nib: Nib;
  serviceWorker: Worker;
  setScenario: (scenario: MockScenarioInput) => Promise<void>;
}

/** Give access to `origin` and turn Nib on there, as the popup's "Enable on this site" does. */
export async function enableSite(nib: Nib, origin = ENABLED): Promise<void> {
  await nib.grant(`${origin}/*`);
  const { enabled } = await nib.request<{ enabled: boolean }>({
    type: 'site.toggle',
    origin,
    enabled: true,
  });
  expect(enabled, `Nib turned on for ${origin}`).toBe(true);
}

/** Script the mock, save a key, enable the fixture site and open `fixture` with Nib running. */
export async function openSite(
  setup: FirefoxSetup,
  fixture: string,
  chunks: string[] = [],
): Promise<Page> {
  await setup.setScenario({ rewrite: { chunks } });
  await setup.nib.request({ type: 'key.set', apiKey: MOCK_KEY });
  await enableSite(setup.nib);
  const page = await openFixture(setup.context, ENABLED, fixture);
  await expect.poll(() => nibRunning(setup.serviceWorker, page)).toBe(true);
  return page;
}

/** Nib's stored settings. */
export async function storedSettings(nib: Nib): Promise<Record<string, unknown>> {
  return nib.background(
    async () =>
      ((await chrome.storage.local.get('nib.settings'))['nib.settings'] ?? {}) as Record<
        string,
        unknown
      >,
  );
}

/** The sites in your list. */
export async function enabledSites(nib: Nib): Promise<string[]> {
  return Object.keys((await storedSettings(nib)).sites ?? {});
}

/** Choose the engine and server in the stored settings, as Options does once access is given. */
export async function setEngine(nib: Nib, check: CheckEngine, url: string): Promise<void> {
  await nib.background(
    async (engine: string, address: string) => {
      const stored = (await chrome.storage.local.get('nib.settings'))['nib.settings'] as
        Record<string, unknown> | undefined;
      if (!stored) throw new Error('no settings stored yet');
      await chrome.storage.local.set({
        'nib.settings': { ...stored, engine: { check: engine, languageToolUrl: address } },
      });
    },
    check,
    url,
  );
}

/** Type `text` at the end of `selector` and wait for `count` underlines there. */
export async function write(
  page: Page,
  serviceWorker: Worker,
  selector: string,
  text: string,
  count: number,
): Promise<UnderlineInfo[]> {
  await page.locator(selector).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
  const field = selector.replace(/^#/, '');
  await expect
    .poll(async () => (await underlinesIn(serviceWorker, page, field)).length)
    .toBe(count);
  return underlinesIn(serviceWorker, page, field);
}

/** Hover an underline and return its card. */
export async function cardFor(page: Page, info: UnderlineInfo): Promise<Locator> {
  const { box } = info;
  await page.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  const card = page.getByTestId('nib-card');
  await expect(card).toBeVisible();
  return card;
}

export const words = (drawn: UnderlineInfo[]) => drawn.map((d) => d.original);

/**
 * FFX-07: Nib's UI is styled: the layer reports how its sheet went in, and
 * an element Nib draws has the layout its stylesheet gives it.
 */
export async function layerStyles(page: Page): Promise<{ styles: string | null; card: string }> {
  return page.evaluate(() => {
    const root = document.querySelector('nib-root')?.shadowRoot;
    const mount = root?.querySelector<HTMLElement>('.nib-layer');
    const card = root?.querySelector<HTMLElement>('[data-testid="nib-card"]');
    return {
      styles: mount?.dataset.styles ?? null,
      card: card ? getComputedStyle(card).position : 'none',
    };
  });
}

/** The text of a field, with blank lines between blocks collapsed. */
export async function textOf(page: Page, selector: string): Promise<string> {
  const text = await page.locator(selector).innerText();
  return text.replace(/\n{2,}/g, '\n').trim();
}
