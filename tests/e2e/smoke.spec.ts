import { expect, test } from './fixtures';
import { installedOptionsPage } from './helpers';

test('smoke: the extension loads and the options page opens with no errors', async ({
  context,
  serviceWorker,
  openOptions,
  consoleErrors,
}) => {
  expect(serviceWorker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/background\.js$/);

  const manifest = await serviceWorker.evaluate(() => chrome.runtime.getManifest());
  expect(manifest.name).toBe('Nib');
  expect(manifest.manifest_version).toBe(3);

  const onInstall = await installedOptionsPage(context);
  await expect(onInstall.getByRole('heading', { level: 1 })).toHaveText('Nib');

  const page = await openOptions();
  await expect(page).toHaveTitle('Nib options');
  await expect(page.getByRole('heading', { name: 'Anthropic API key' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Models' })).toBeVisible();
  await expect(page.getByTestId('key-state')).not.toHaveAttribute('data-state', 'loading');

  expect(consoleErrors).toEqual([]);
});
