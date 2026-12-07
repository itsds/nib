import { expect, test } from './fixtures';
import {
  badge,
  clickTest,
  installedOptionsPage,
  keyState,
  storedEntries,
  typeKey,
} from './helpers';

const VALID_KEY = 'sk-ant-api03-e2e-valid-key-000000';

test.describe('API key test on the options page', () => {
  test('NET-01: first run opens the options page and asks for a key; Test with no key says so without a request', async ({
    context,
    serviceWorker,
    mockCalls,
  }) => {
    const page = await installedOptionsPage(context);
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'missing');
    await expect(page.getByTestId('key-state')).toContainText('Add your API key');
    expect(await badge(serviceWorker)).toEqual({ text: '!', title: 'Nib: add your API key' });

    await clickTest(page);
    const result = page.getByTestId('key-result');
    await expect(result).toHaveAttribute('data-result', 'problem');
    await expect(result).toHaveText('Add your API key to start using Nib.');
    await expect(page.getByLabel('API key', { exact: true })).toBeFocused();
    expect(await mockCalls()).toEqual([]);
  });

  test('a valid key shows ✓, is saved, and clears the field and the badge', async ({
    serviceWorker,
    openOptions,
    mockCalls,
  }) => {
    const page = await openOptions();
    await typeKey(page, VALID_KEY);
    await clickTest(page);
    await expect(page.getByTestId('key-result')).toHaveText('✓ Your key works and is saved.');
    await expect(page.getByTestId('key-result')).toHaveAttribute('data-result', 'ok');
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'valid');
    await expect(page.getByLabel('API key', { exact: true })).toHaveValue('');
    expect(await badge(serviceWorker)).toMatchObject({ text: '' });
    expect(await mockCalls()).toEqual(['testKey']);

    // Testing again uses the saved key.
    await clickTest(page);
    await expect(page.getByTestId('key-result')).toHaveText('✓ Your key works.');
  });

  test('NET-02: an invalid key gets a specific message and is not saved', async ({
    serviceWorker,
    openOptions,
  }) => {
    const page = await openOptions();
    await typeKey(page, 'wrong-key-1234567890');
    await clickTest(page);
    const result = page.getByTestId('key-result');
    await expect(result).toHaveAttribute('data-result', 'problem');
    await expect(result).toContainText('Anthropic rejected this API key');
    await expect(result.getByRole('link', { name: 'Open the Anthropic Console' })).toBeVisible();
    expect(await keyState(page)).toBe('missing');
    expect(await badge(serviceWorker)).toMatchObject({ text: '!' });
    expect(Object.keys(await storedEntries(serviceWorker))).not.toContain('nib.secret.apiKey');
  });

  test('NET-02: a saved key that is later revoked shows "!" and asks for a new key', async ({
    serviceWorker,
    openOptions,
    setScenario,
  }) => {
    const page = await openOptions();
    await typeKey(page, VALID_KEY);
    await page.getByRole('button', { name: 'Save without testing' }).click();
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'unknown');

    await setScenario({ testKey: { ok: false, code: 'BAD_KEY' } });
    await clickTest(page);
    await expect(page.getByTestId('key-result')).toContainText('Anthropic rejected this API key');
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'invalid');
    await expect(page.getByTestId('key-state')).toContainText('Paste a new key');
    expect(await badge(serviceWorker)).toEqual({
      text: '!',
      title: 'Nib: your API key was rejected',
    });
  });

  test('NET-05: offline, Test says so and sends no request', async ({
    context,
    openOptions,
    mockCalls,
  }) => {
    const page = await openOptions();
    await typeKey(page, VALID_KEY);
    await context.setOffline(true);
    await clickTest(page);
    await expect(page.getByTestId('key-result')).toHaveText(
      "You're offline. Nib will resume when your connection is back.",
    );
    expect(await mockCalls()).toEqual([]);
    expect(await keyState(page)).toBe('missing');

    await context.setOffline(false);
    await clickTest(page);
    await expect(page.getByTestId('key-result')).toHaveText('✓ Your key works and is saved.');
  });

  test('a billing problem gets a specific message', async ({ openOptions, setScenario }) => {
    await setScenario({ testKey: { ok: false, code: 'BILLING' } });
    const page = await openOptions();
    await typeKey(page, VALID_KEY);
    await clickTest(page);
    await expect(page.getByTestId('key-result')).toContainText(
      'Check your Anthropic Console billing',
    );
    await expect(page.getByTestId('key-result').getByRole('link')).toHaveAttribute(
      'href',
      'https://platform.claude.com/',
    );
  });

  test('NET-11: a blocked connection gets a hint about VPNs, proxies and firewalls', async ({
    openOptions,
    setScenario,
  }) => {
    await setScenario({ testKey: { ok: false, code: 'NETWORK' } });
    const page = await openOptions();
    await typeKey(page, VALID_KEY);
    await clickTest(page);
    await expect(page.getByTestId('key-result')).toContainText("Couldn't reach api.anthropic.com");
    await expect(page.getByTestId('key-result')).toContainText('VPN');
  });

  test('LLM-09: a wrong rewrite model is named, and the working key is still saved', async ({
    openOptions,
    setScenario,
  }) => {
    await setScenario({ testKey: { ok: false, code: 'BAD_MODEL', field: 'rewrite' } });
    const page = await openOptions();
    await typeKey(page, VALID_KEY);
    await clickTest(page);
    const result = page.getByTestId('key-result');
    await expect(result).toContainText('Your key works and is saved. Rewrite model:');
    await expect(result.getByRole('link', { name: 'Check the model names below' })).toHaveAttribute(
      'href',
      '#models',
    );
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'valid');
  });

  test('the key field is masked, can be shown, and rejects text that is not a key', async ({
    openOptions,
    mockCalls,
  }) => {
    const page = await openOptions();
    const field = page.getByLabel('API key', { exact: true });
    await expect(field).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(field).toHaveAttribute('type', 'text');
    await expect(page.getByRole('button', { name: 'Hide' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'Hide' }).click();
    await expect(field).toHaveAttribute('type', 'password');

    await typeKey(page, 'has spaces in it');
    await clickTest(page);
    await expect(page.locator('#api-key-error')).toBeVisible();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(await mockCalls()).toEqual([]);
  });

  test('removing the saved key brings back the "!" badge', async ({
    serviceWorker,
    openOptions,
  }) => {
    const page = await openOptions();
    await typeKey(page, VALID_KEY);
    await clickTest(page);
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'valid');
    await page.getByRole('button', { name: 'Remove saved key' }).click();
    await expect(page.getByTestId('key-state')).toHaveAttribute('data-state', 'missing');
    await expect(page.getByTestId('key-result')).toHaveText('Key removed.');
    expect(await badge(serviceWorker)).toEqual({ text: '!', title: 'Nib: add your API key' });
    expect(Object.keys(await storedEntries(serviceWorker))).not.toContain('nib.secret.apiKey');
  });
});

test.describe('models', () => {
  test('defaults are shown, a bad ID is refused, and a good one is saved', async ({
    openOptions,
    serviceWorker,
  }) => {
    const page = await openOptions();
    const check = page.getByLabel('Live check model');
    const rewrite = page.getByLabel('Rewrite model');
    await expect(check).toHaveValue('claude-haiku-5-5');
    await expect(rewrite).toHaveValue('claude-opus-5-5');

    await check.fill('not a model id');
    await expect(check).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#model-check-error')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save models' })).toBeDisabled();

    await check.fill('claude-sonnet-5-5');
    await page.getByRole('button', { name: 'Save models' }).click();
    await expect(page.getByTestId('models-result')).toHaveText(
      'Saved. Click Test above to check the new models.',
    );
    const settings = await serviceWorker.evaluate(
      async () =>
        (await chrome.storage.local.get('nib.settings'))['nib.settings'] as { models: unknown },
    );
    expect(settings.models).toEqual({ check: 'claude-sonnet-5-5', rewrite: 'claude-opus-5-5' });

    await page.getByRole('button', { name: 'Reset to defaults' }).click();
    await expect(check).toHaveValue('claude-haiku-5-5');
  });
});
