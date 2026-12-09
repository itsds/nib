import type { ConsoleMessage, Page } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './fixtures';
import { TEH } from './live-helpers';
import { fromExtensionPage, openSite, pressCommand, serveFixtures } from './sites';

/**
 * Security review (docs/PLAN.md task 5.6, section 3.10) in a real Chrome:
 * what the unit tests show for each module, shown end to end.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

test("PRV-03: a content script cannot read the stored key, or any of Nib's storage", async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  // The key is saved (openSite saves one): the background reads it.
  expect(
    await serviceWorker.evaluate(async () => Object.keys(await chrome.storage.local.get(null))),
  ).toContain('nib.secret.apiKey');
  // Code in the content scripts' world, where a bug or a compromised
  // dependency would run: Chrome refuses the storage outright (rule 1:
  // `TRUSTED_CONTEXTS`), so nothing there can read the key.
  const tried = await serviceWorker.evaluate(async (url) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === url);
    if (tab?.id === undefined) throw new Error('no tab');
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'ISOLATED',
      func: async () => {
        const attempt = async (area: { get(keys: null): Promise<object> }) => {
          try {
            return `read ${Object.keys(await area.get(null)).length} keys`;
          } catch (error) {
            return `refused: ${error instanceof Error ? error.message : String(error)}`;
          }
        };
        return {
          local: await attempt(chrome.storage.local),
          session: await attempt(chrome.storage.session),
        };
      },
    });
    return frame?.result as { local: string; session: string };
  }, page.url());
  expect(tried.local).toMatch(/^refused: Access to storage is not allowed from this context/);
  expect(tried.session).toMatch(/^refused: Access to storage is not allowed from this context/);
});

/** Words that occur nowhere but in what you type and in what the model writes back. */
const TYPED = 'Quixotrel';
const WRITTEN = 'Vorplexian';
/** Put in storage.local on purpose, to show the scan finds what is on disk. */
const CANARY = 'Zymurgatek';

/** Nib's own stores in a Chrome profile: storage.local and .sync, IndexedDB, Local Storage, its service worker. */
const NIB_STORES = [
  'Local Extension Settings',
  'Sync Extension Settings',
  'Managed Extension Settings',
  'Extension State',
  'IndexedDB',
  'Local Storage',
  'Service Worker',
  'Storage',
];

async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
}

/** Every file of Nib's stores that holds `word`, as UTF-8 or as UTF-16 (Local Storage). */
async function filesWith(profile: string, word: string): Promise<string[]> {
  const needles = [Buffer.from(word, 'utf8'), Buffer.from(word, 'utf16le')];
  const found: string[] = [];
  for (const store of NIB_STORES) {
    for (const file of await files(path.join(profile, store))) {
      const bytes = await readFile(file).catch(() => null);
      if (bytes && needles.some((n) => bytes.includes(n))) found.push(path.relative(profile, file));
    }
  }
  return found;
}

async function profilePath(page: Page): Promise<string> {
  await page.goto('chrome://version');
  const text = (await page.locator('#profile_path').textContent())?.trim();
  if (!text) throw new Error('no profile path on chrome://version');
  return text;
}

test('PRV-04: what you type and what Claude writes back never reach the disk or a log', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(60_000);
  // Every console line of every page, content script and the service worker, at any level.
  const lines: string[] = [];
  const keep = (message: ConsoleMessage) => lines.push(message.text());
  context.on('console', keep);
  serviceWorker.on('console', keep);

  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  // The mock's script lives in storage.local, so neither word is in it
  // whole: the rewrite streams WRITTEN in two pieces, and only Nib, if it
  // kept the text, would put it together.
  await setScenario({
    check: { issues: [TEH] },
    rewrite: { chunks: [WRITTEN.slice(0, 4), `${WRITTEN.slice(4)} has the plan `, 'ready.'] },
  });

  // A live check, then Fix all from the Badge's panel.
  const composer = page.locator('#composer');
  await composer.click();
  await page.keyboard.type(`${TYPED} teh plan is ready`);
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toHaveAttribute('data-state', 'issues');
  await badge.click();
  const panel = page.getByTestId('nib-panel');
  await panel.getByTestId('nib-fix-all').click();
  await expect(composer).toHaveValue(`${TYPED} the plan is ready`);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // A rewrite, replaced.
  await composer.click();
  await pressCommand(serviceWorker, page);
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done');
  await panel.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(panel.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(composer).toHaveValue(`${WRITTEN} has the plan ready.`);

  // The control: something Nib's background does write is found.
  await serviceWorker.evaluate((canary) => chrome.storage.local.set({ 'nib.e2e': canary }), CANARY);
  const profile = await profilePath(await context.newPage());
  await expect
    .poll(() => filesWith(profile, CANARY), { message: 'the scan finds storage.local on disk' })
    .toEqual([expect.stringMatching(/^Local Extension Settings/)]);

  expect(await filesWith(profile, TYPED), 'your text on disk').toEqual([]);
  expect(await filesWith(profile, WRITTEN), "Claude's text on disk").toEqual([]);
  // The diagnostics hold kinds and counts (rule 6).
  const diag = JSON.stringify(await fromExtensionPage(context, { type: 'diag.list' }));
  expect(diag).toContain('apply.insert-text');
  expect(diag).not.toContain(TYPED);
  expect(diag).not.toContain(WRITTEN);
  expect(lines.filter((line) => line.includes(TYPED) || line.includes(WRITTEN))).toEqual([]);
});
