import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { ENABLED, fromExtensionPage, openSite, serveFixtures } from './sites';

/**
 * "Hide Chrome's own spelling underlines" (docs/PLAN.md task 4.9): off by
 * default; when on, a field Nib checks as you type gets spellcheck="false",
 * and its own value back the moment Nib stops checking it. A site's own
 * spellcheck="false" stays as it is (FLD-17).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const spellcheckOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.getAttribute('spellcheck'));

/** Focus a field the way you would; Nib looks at it then. */
async function use(page: Page, selector: string): Promise<void> {
  await page.bringToFront();
  await page.locator(selector).click();
}

test('the option hides the browser spellcheck where Nib checks live, and puts it back', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite(
    { context, extensionId, serviceWorker, setScenario },
    'contenteditable',
    [],
  );
  await page.locator('#plain').evaluate((el) => el.setAttribute('spellcheck', 'true'));

  // Off by default: nothing changes.
  await use(page, '#plain');
  await page.waitForTimeout(300);
  expect(await spellcheckOf(page, '#plain')).toBe('true');

  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#checking`);
  await options.getByRole('checkbox', { name: /^Hide Chrome's own spelling underlines/ }).check();
  await expect(options.getByTestId('checking-result')).toHaveText(
    "Chrome's spelling underlines are hidden where Nib checks as you type.",
  );

  // The open tab hears of it (USR-06): the field in use now, and the next one you use.
  await expect.poll(() => spellcheckOf(page, '#plain')).toBe('false');
  await use(page, '#role');
  await expect.poll(() => spellcheckOf(page, '#role')).toBe('false');

  // A pause gives every field its own value back; the end of it hides it again.
  await fromExtensionPage(context, { type: 'pause.set', until: Date.now() + 3_600_000 });
  await expect.poll(() => spellcheckOf(page, '#plain')).toBe('true');
  await expect.poll(() => spellcheckOf(page, '#role')).toBeNull();
  await fromExtensionPage(context, { type: 'pause.set', until: null });
  await expect.poll(() => spellcheckOf(page, '#role')).toBe('false');

  // Turned off: back as the site had it.
  await options.bringToFront();
  await options.getByRole('checkbox', { name: /^Hide Chrome's own spelling underlines/ }).uncheck();
  await expect(options.getByTestId('checking-result')).toHaveText(
    "Chrome's spelling underlines are back.",
  );
  await expect.poll(() => spellcheckOf(page, '#plain')).toBe('true');
  await expect.poll(() => spellcheckOf(page, '#role')).toBeNull();
});

test('FLD-17: with the option on, a site\'s own spellcheck="false" stays; turning the site off puts the rest back', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await serviceWorker.evaluate(async () => {
    const stored = (await chrome.storage.local.get('nib.settings'))['nib.settings'] as {
      ui: Record<string, unknown>;
    };
    await chrome.storage.local.set({
      'nib.settings': { ...stored, ui: { ...stored.ui, hideNativeSpellcheck: true } },
    });
  });
  await page.evaluate(() => {
    document.getElementById('subject')?.setAttribute('spellcheck', 'false');
    document.getElementById('long')?.setAttribute('spellcheck', 'false');
  });

  await use(page, '#ta');
  await expect.poll(() => spellcheckOf(page, '#ta')).toBe('false');
  // A search box isn't checked as you type: the browser keeps its spellcheck.
  await use(page, '#search');
  await page.waitForTimeout(300);
  expect(await spellcheckOf(page, '#search')).toBeNull();
  // The site's own "false" (FLD-17), on an <input> Nib leaves alone and on a
  // main editor Nib checks: both stay "false" after Nib lets go.
  await use(page, '#subject');
  await use(page, '#long');
  await expect.poll(() => spellcheckOf(page, '#long')).toBe('false');

  await fromExtensionPage(context, { type: 'site.toggle', origin: ENABLED, enabled: false });
  await expect.poll(() => spellcheckOf(page, '#ta')).toBeNull();
  expect(await spellcheckOf(page, '#subject')).toBe('false');
  expect(await spellcheckOf(page, '#long')).toBe('false');
});
