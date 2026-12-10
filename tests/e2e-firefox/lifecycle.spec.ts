import { TEH, underlinesIn } from '../e2e/live-helpers';
import { ENABLED, nibRunning, openFixture, pressCommand, serveFixtures } from '../e2e/sites';
import { expect, test } from './fixtures';
import { enabledSites, openSite, write } from './helpers';

/**
 * Nib's life in Firefox: the event page stops (FFX-02, as EXT-01 in Chrome),
 * and site access changes in about:addons (FFX-04, EXT-04).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

/** A global in the event page's memory: gone once it has restarted. */
const mark = () => {
  (globalThis as { e2eMarker?: boolean }).e2eMarker = true;
};
const marked = () => (globalThis as { e2eMarker?: boolean }).e2eMarker === true;

test('FFX-02, EXT-01: after Firefox stops the event page, the next check, the hotkey and a rewrite still work', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
  mockCalls,
}) => {
  const rewrite = 'I have an apple.';
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'chat', [rewrite]);
  await setScenario({ check: { issues: [TEH] }, rewrite: { chunks: [rewrite] } });
  await nib.background(mark);
  await nib.terminate();

  // The next check works, and the event page that answers it is a new one.
  await write(page, serviceWorker, '#note', 'I saw teh cat', 1);
  expect(await nib.background(marked)).toBe(false);

  // The key, the site and the open tab's content script all carried over.
  await page.locator('#composer').click();
  await page.keyboard.type('i has a apple');
  expect(await pressCommand(serviceWorker, page)).toBe('opened');
  await page.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-output')).toHaveText(rewrite);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.locator('#composer')).toHaveValue(rewrite);
  expect(await mockCalls()).toContain('rewrite');
});

test('FFX-02, TIM-13: the event page stops during a rewrite: "Connection lost." with Retry, and Retry works', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}, testInfo) => {
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'textarea');
  await setScenario({ delayMs: 30_000, rewrite: { chunks: ['I have an apple.'] } });
  await page.locator('#ta').fill('I has an apple.');
  await pressCommand(serviceWorker, page);
  const panel = page.getByTestId('nib-panel');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(page.getByTestId('nib-thinking')).toBeVisible();
  // Asked as about:debugging asks, Firefox may put the stop off while a
  // rewrite runs (recorded, not asserted). Then stop it as a crash would.
  await nib.background(mark);
  await nib.terminate();
  const stillUp = await nib.background(marked);
  testInfo.annotations.push({
    type: 'firefox',
    description: `a stop asked for mid-rewrite ${stillUp ? 'was put off' : 'stopped the page'}`,
  });
  console.log(
    `[FFX-02] a stop asked for mid-rewrite ${stillUp ? 'was put off' : 'stopped the page'}`,
  );
  if (stillUp) await nib.terminate({ force: true });

  const error = page.getByTestId('nib-error');
  await expect(error).toHaveAttribute('data-code', 'CONNECTION_LOST');
  await expect(page.locator('#ta')).toHaveValue('I has an apple.');

  await setScenario({ rewrite: { chunks: ['I have an apple.'] } });
  await error.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('nib-output')).toHaveText('I have an apple.');
});

test('FFX-04, EXT-04: access removed in about:addons turns Nib off on that site at once', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'textarea');
  await nib.revoke(`${ENABLED}/*`);
  await expect.poll(() => enabledSites(nib)).not.toContain(ENABLED);
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(false);
  await page.reload();
  expect(await nibRunning(serviceWorker, page)).toBe(false);
});

test('FFX-04, PRV-01: access given in about:addons, even to every site, turns nothing on', async ({
  context,
  nib,
  serviceWorker,
}) => {
  await nib.grant('https://*/*');
  const page = await openFixture(context, ENABLED, 'textarea');
  await page.locator('#ta').click();
  await page.keyboard.type(' more text');
  // Nib reads nothing there: no content script, and the site isn't in your list.
  await expect.poll(() => nibRunning(serviceWorker, page), { timeout: 3000 }).toBe(false);
  expect(await enabledSites(nib)).toEqual([]);
});

test('FFX-03: a site the popup asked for is turned on once access is given, even with the popup gone', async ({
  context,
  nib,
  serviceWorker,
}) => {
  // What the popup sends just before Firefox's prompt (and may close it).
  await nib.request({ type: 'site.intent', origin: ENABLED });
  await nib.grant(`${ENABLED}/*`);
  await expect.poll(() => enabledSites(nib)).toContain(ENABLED);
  const page = await openFixture(context, ENABLED, 'textarea');
  await expect.poll(() => nibRunning(serviceWorker, page)).toBe(true);
});

test('USR-04: the toggle-site hotkey turns checking off and on for the site', async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'chat');
  await setScenario({ check: { issues: [TEH] } });
  await write(page, serviceWorker, '#note', 'I saw teh cat', 1);
  expect(await pressCommand(serviceWorker, page, 'toggle-site')).toBe('off');
  await expect.poll(async () => (await underlinesIn(serviceWorker, page, 'note')).length).toBe(0);
  expect(await pressCommand(serviceWorker, page, 'toggle-site')).toBe('on');
});
