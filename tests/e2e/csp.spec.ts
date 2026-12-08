import type { Page } from '@playwright/test';
import { editorAdapter } from './editors';
import { expect, test } from './fixtures';
import { openSite, polish, serveFixtures, topHook } from './sites';

/**
 * PRV-07: a page with a strict Content Security Policy and Trusted Types
 * (like Gmail and GitHub). Nib's content script runs in its own world and
 * draws its UI with DOM calls, constructable style sheets and CSSOM styles,
 * so it attaches, edits and shows its UI there without breaking a rule.
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

const violations = (page: Page) =>
  page.evaluate(() => (window as unknown as { cspViolations: string[] }).cspViolations);

test('PRV-07: strict CSP and Trusted Types — Nib attaches, edits and shows its UI with no violation', async ({
  consoleErrors,
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const rewrite = 'I have an apple.';
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'strict-csp', [
    rewrite,
  ]);

  // A rich editor: a fix goes in through the editor's own editing path.
  const editor = await editorAdapter(page, serviceWorker, '#csp-editor');
  expect(
    await topHook<string>(
      serviceWorker,
      page,
      'fix',
      editor.index,
      { original: 'Their' },
      'They are',
    ),
  ).toMatch(/^applied:/);
  await expect(page.locator('#csp-editor')).toHaveText('They are going to the park today.');
  await expect(page.locator('#csp-editor b')).toHaveText('park');

  // A textarea: the badge shows, styled, and Polish → Replace works.
  const field = page.locator('#csp-ta');
  await field.click();
  const badge = page.getByTestId('nib-badge');
  await expect(badge).toBeVisible();
  // Its style sheet applied: a laid-out, round button, not a bare default one.
  const box = await badge.boundingBox();
  expect(box?.width).toBeGreaterThan(8);
  expect(await badge.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('50%');

  await polish(page, serviceWorker);
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(field).toHaveValue(rewrite);

  // Nothing Nib did broke a rule. (The test's fixture fails on any console error, too.)
  expect(await violations(page)).toEqual([]);
  expect(consoleErrors).toEqual([]);

  // And the policy really is on: a string sent to an HTML sink throws (Trusted Types).
  expect(
    await page.evaluate(() => {
      try {
        new DOMParser().parseFromString('<b>x</b>', 'text/html');
        return 'allowed';
      } catch (error) {
        return (error as Error).name;
      }
    }),
  ).toBe('TypeError');
  await expect
    .poll(() => violations(page))
    .toEqual(['require-trusted-types-for: trusted-types-sink']);
  // That probe's own report is the one expected console error.
  await expect.poll(() => consoleErrors.length).toBe(1);
  expect(consoleErrors[0]).toMatch(/requires 'TrustedHTML' assignment/);
  consoleErrors.length = 0;
});
