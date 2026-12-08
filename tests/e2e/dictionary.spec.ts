import type { BrowserContext, Page, Worker } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import { TEH, storedSettings, typeAndWait, underlinesIn } from './live-helpers';
import { openSite, serveFixtures } from './sites';

/**
 * The dictionary manager and the right-click menu (docs/PLAN.md task 4.3).
 * A word added anywhere reaches every open tab at once (USR-03).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const SENTENCE = 'Remember to buy teh milk on the way home';

async function dictionaryPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html#dictionary`);
  await expect(page.getByRole('heading', { name: 'Dictionary' })).toBeVisible();
  return page;
}

async function dictionaryMenu(serviceWorker: Worker, page: Page, selection: string) {
  return serviceWorker.evaluate(
    ([url, text]) =>
      (
        globalThis as unknown as {
          nibTest: { dictionaryMenu(u: string, s: string): Promise<string> };
        }
      ).nibTest.dictionaryMenu(url, text),
    [page.url(), selection] as const,
  );
}

test('USR-03: a word added in Options takes its underline away in an open tab at once; removing it brings it back', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await typeAndWait(page, '#note', SENTENCE, 'issues');
  expect(await underlinesIn(serviceWorker, page, 'note')).toHaveLength(1);

  const options = await dictionaryPage(context, extensionId);
  await expect(options.getByTestId('dictionary-empty')).toBeVisible();
  await options.getByLabel('Add a word or short phrase').fill('Teh');
  await options.getByRole('button', { name: 'Add word' }).click();
  await expect(options.getByTestId('dictionary-result')).toHaveText('Added “Teh”.');
  await expect(options.getByTestId('dictionary-count')).toHaveText('1 entry of 5,000.');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);

  await options.getByRole('button', { name: 'Remove Teh' }).click();
  await expect(options.getByTestId('dictionary-empty')).toBeVisible();
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(1);
});

test('USR-03: "Add to Nib’s dictionary" in the right-click menu takes the underline away and says so', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'chat', []);
  await setScenario({ check: { issues: [TEH] } });
  await typeAndWait(page, '#note', SENTENCE, 'issues');

  expect(await dictionaryMenu(serviceWorker, page, 'teh')).toBe('added');
  await expect(page.getByTestId('nib-toast')).toHaveText(
    "Added to Nib's dictionary. Nib won't flag it again.",
  );
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);
  expect((await storedSettings(serviceWorker)).dictionary).toEqual(['teh']);

  expect(await dictionaryMenu(serviceWorker, page, 'TEH')).toBe('exists');
  await expect(page.getByTestId('nib-toast')).toHaveText("It's already in Nib's dictionary.");
  expect(await dictionaryMenu(serviceWorker, page, 'x'.repeat(80))).toBe('invalid');
  await expect(page.getByTestId('nib-toast')).toHaveText(
    'Select one word or a short phrase (up to 64 characters, one line).',
  );
});

test('the dictionary can be searched, imported from a word list and exported', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const options = await dictionaryPage(context, extensionId);
  await options.getByTestId('dictionary-file').setInputFiles({
    name: 'words.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(`Kubernetes\nkubectl\n\nAnthropic\nanthropic\n${'y'.repeat(70)}\n`),
  });
  await expect(options.getByTestId('dictionary-result')).toHaveText(
    'Added 3 words. 1 was already there. Skipped 1 (more than 64 characters).',
  );
  await expect(options.getByTestId('dictionary-count')).toHaveText('3 entries of 5,000.');
  await expect(options.getByTestId('dictionary-list').locator('li')).toHaveText([
    /Anthropic/,
    /kubectl/,
    /Kubernetes/,
  ]);

  await options.getByLabel('Search').fill('KUBE');
  await expect(options.getByTestId('dictionary-list').locator('li')).toHaveText([
    /kubectl/,
    /Kubernetes/,
  ]);
  await options.getByLabel('Search').fill('nothing here');
  await expect(options.getByText('No entries match.')).toBeVisible();

  const download = options.waitForEvent('download');
  await options.locator('#dictionary').getByRole('button', { name: 'Export' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('nib-dictionary.txt');
  expect(await readFile(await file.path(), 'utf8')).toBe('Anthropic\nkubectl\nKubernetes\n');
  expect((await storedSettings(serviceWorker)).dictionary).toEqual([
    'Kubernetes',
    'kubectl',
    'Anthropic',
  ]);
});
