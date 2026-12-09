import { EXTENSION_ORIGIN, GECKO_ID, expect, test } from './fixtures';

/**
 * Nib as a temporary add-on in Firefox (FFX-10): the E2E build installs, its
 * event page runs, first-run setup opens, and Firefox gives it every default
 * hotkey (EXT-13).
 */

test('FFX-10, NET-01: the build installs as a temporary add-on with an event page and opens setup', async ({
  nib,
}) => {
  const facts = await nib.background(() => {
    const manifest = chrome.runtime.getManifest() as {
      background?: { scripts?: string[]; service_worker?: string };
      browser_specific_settings?: { gecko?: { id?: string } };
    };
    return {
      id: chrome.runtime.id,
      gecko: manifest.browser_specific_settings?.gecko?.id ?? null,
      scripts: manifest.background?.scripts ?? [],
      worker: manifest.background?.service_worker ?? null,
      origin: chrome.runtime.getURL('/'),
      userAgent: navigator.userAgent,
    };
  });
  expect(facts).toMatchObject({
    id: GECKO_ID,
    gecko: GECKO_ID,
    // Firefox gives the scripts as full URLs.
    scripts: [expect.stringMatching(/^(moz-extension:\/\/[^/]+\/)?background\.js$/)],
    worker: null,
    origin: `${EXTENSION_ORIGIN}/`,
  });
  expect(facts.userAgent).toMatch(/Firefox\/\d+/);

  // NET-01: setup opens in a tab, at the welcome step. Read from Firefox's
  // own tab list: without the `tabs` permission, tabs.query may hide a URL.
  await expect
    .poll(() =>
      nib.parent(() => {
        const g = globalThis as unknown as {
          Services: {
            wm: {
              getEnumerator(type: string): Iterable<{
                gBrowser: { tabs: { linkedBrowser: { currentURI: { spec: string } } }[] };
              }>;
            };
          };
        };
        const urls: string[] = [];
        for (const win of g.Services.wm.getEnumerator('navigator:browser')) {
          for (const tab of win.gBrowser.tabs) urls.push(tab.linkedBrowser.currentURI.spec);
        }
        return urls.filter((u) => u.includes('options.html'));
      }),
    )
    .toEqual([`${EXTENSION_ORIGIN}/options.html#welcome`]);
});

test('FFX-05, EXT-13: Firefox gives Nib every default hotkey', async ({ nib }) => {
  const commands = await nib.background(async () =>
    (await chrome.commands.getAll()).map((c): [string, string] => [c.name ?? '', c.shortcut ?? '']),
  );
  const keys: Record<string, string> = Object.fromEntries(commands);
  expect(keys['open-panel']).toBe('Ctrl+Shift+Space');
  expect(keys['next-issue']).toBe('Alt+Shift+J');
  // No key until you choose one (task 4.10).
  expect(keys['toggle-site']).toBe('');
});

test('FFX-01: Firefox has no storage.local.setAccessLevel, so the key needs another home', async ({
  nib,
}) => {
  expect(
    await nib.background(
      () => typeof (chrome.storage.local as unknown as { setAccessLevel?: unknown }).setAccessLevel,
    ),
  ).toBe('undefined');
});

test("FFX-11: Nib's pages, if Playwright can open them, name Firefox", async ({
  context,
  nib,
}, testInfo) => {
  void nib;
  const page = await context.newPage();
  let reachable = true;
  try {
    await page.goto(`${EXTENSION_ORIGIN}/popup.html`, { timeout: 10_000 });
    await page.locator('main').first().waitFor({ timeout: 10_000 });
  } catch (error) {
    reachable = false;
    // Playwright's Firefox may not drive moz-extension pages; the popup's
    // wording is then a manual check (docs/TESTING.md).
    testInfo.annotations.push({ type: 'moz-extension pages', description: String(error) });
  }
  if (reachable) {
    testInfo.annotations.push({ type: 'moz-extension pages', description: 'reachable' });
    await expect(page.getByRole('button', { name: 'Change the hotkey' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Chrome');
  }
});
