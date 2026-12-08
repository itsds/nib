import type { BrowserContext, Page, Worker } from '@playwright/test';
import { expect, test } from './fixtures';
import { openSite, serveFixtures } from './sites';

/**
 * The developer debug overlay (task 2.12), in the E2E build (a developer
 * build): switched on from the popup, it boxes each paragraph Nib extracts
 * and lists the model text next to the field. Quotes, signatures and grey
 * suggestions get no box (SITE-GM-03). Production builds leave it out:
 * `npm run verify:build` checks that.
 */

type Box = { left: number; top: number; right: number; bottom: number };

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function tabIdOf(serviceWorker: Worker, page: Page): Promise<number> {
  return serviceWorker.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((tab) => tab.url === url)?.id ?? -1;
  }, page.url());
}

/** Flips the popup's switch for the tab `page` is in, then goes back to the page. */
async function setOverlay(
  context: BrowserContext,
  extensionId: string,
  tabId: number,
  page: Page,
  on: boolean,
): Promise<void> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
  const box = popup.getByTestId('nib-popup-debug').getByRole('checkbox');
  await expect(box).toBeEnabled();
  await box.setChecked(on);
  await popup.close();
  await page.bringToFront();
}

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const rectOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    return { left, top, right, bottom };
  });

async function boxes(page: Page): Promise<(Box & { paragraph: number })[]> {
  return page.getByTestId('nib-debug-box').evaluateAll((els) =>
    els.map((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom, paragraph: Number((el as HTMLElement).dataset.paragraph) };
    }),
  );
}

test('SITE-GM-03: the debug overlay boxes the paragraphs Nib reads and leaves out the suggestion, signature and quote', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'gmail-like',
    [],
  );
  await setOverlay(context, extensionId, await tabIdOf(serviceWorker, page), page, true);
  await page.locator('#body-1').click();

  const panel = page.getByTestId('nib-debug-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('nib-debug-title')).toHaveText(/^gmail · contenteditable · v\d+$/);
  await expect(page.getByTestId('nib-debug-text')).toHaveText([
    'hi sam, can we meet tomorow at 3 pm?',
    'I has the the agenda ready.',
  ]);

  const drawn = await boxes(page);
  expect(new Set(drawn.map((b) => b.paragraph))).toEqual(new Set([0, 1]));
  const field = await rectOf(page, '#body-1');
  const signature = await rectOf(page, '#body-1 .gmail_signature');
  const quote = await rectOf(page, '#body-1 > .gmail_quote');
  for (const b of drawn) {
    expect(overlaps(b, field)).toBe(true);
    expect(overlaps(b, signature)).toBe(false);
    expect(overlaps(b, quote)).toBe(false);
  }

  // It follows your typing.
  // The caret goes before "I has": a click could land in the grey suggestion, which Nib leaves out.
  await page.locator('#body-1').evaluate((body) => {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!(node as Text).data.startsWith('I has')) continue;
      document.getSelection()?.collapse(node, 0);
      return;
    }
  });
  await page.keyboard.type('So ');
  await expect(page.getByTestId('nib-debug-text').last()).toHaveText(
    'So I has the the agenda ready.',
  );

  await setOverlay(context, extensionId, await tabIdOf(serviceWorker, page), page, false);
  await expect(page.getByTestId('nib-debug-overlay')).toHaveCount(0);
});

test('the debug overlay measures a textarea through its mirror: every box sits inside the field', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await setOverlay(context, extensionId, await tabIdOf(serviceWorker, page), page, true);
  await page.locator('#ta').click();
  await expect(page.getByTestId('nib-debug-text')).toHaveText([
    'i has a apple. Their going to the park at 5 pm on May 3.',
  ]);
  const field = await rectOf(page, '#ta');
  const drawn = await boxes(page);
  expect(drawn.length).toBeGreaterThan(0);
  for (const b of drawn) {
    expect(b.left).toBeGreaterThanOrEqual(field.left - 1);
    expect(b.right).toBeLessThanOrEqual(field.right + 1);
    expect(b.top).toBeGreaterThanOrEqual(field.top - 1);
    expect(b.bottom).toBeLessThanOrEqual(field.bottom + 1);
  }
});
