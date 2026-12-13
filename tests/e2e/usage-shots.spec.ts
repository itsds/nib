import type { Locator, Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { MockScenarioInput } from '../../src/engine/mock';
import { DOCS, DOC_URL, copyAll, serveCanvasEditor } from './canvas';
import { expect, installedOptionsPage, test } from './fixtures';
import {
  enableSite,
  grantOrigin,
  nibRunning,
  preapprove,
  pressCommand,
  serveFixtures,
} from './sites';

/**
 * The pictures in docs/USAGE.md, taken from the real extension with the
 * MockEngine: first run, live checks on a plain compose window
 * (tests/fixtures/compose.html), the card, the Badge's list, a rewrite, the
 * Google Docs panel, the popup and Options. It runs with the E2E suite as a
 * walk through the guide; `NIB_USAGE_SHOTS=1 npx playwright test usage-shots`
 * also saves the pictures to docs/screenshots/.
 */

const SHOTS = process.env.NIB_USAGE_SHOTS === '1';
const OUT = path.resolve(import.meta.dirname, '../../docs/screenshots');
const MAIL = 'https://mail.nib.test';

test.use({ deviceScaleFactor: 2 });

type Issue = NonNullable<NonNullable<MockScenarioInput['check']>['issues']>[number];

/** What the mock engine flags in the compose window: red, violet and blue underlines. */
const ISSUES: Issue[] = [
  {
    original: 'has',
    replacements: ['have'],
    context_before: 'I ',
    context_after: ' read',
    category: 'grammar',
    explanation: 'Use "have" with "I".',
    confidence: 'high',
  },
  {
    original: 'realy',
    replacements: ['really'],
    context_before: 'a ',
    context_after: ' strong',
    category: 'spelling',
    explanation: 'Looks like a typo.',
    confidence: 'high',
  },
  {
    original: 'kind of a mess',
    replacements: ['in need of some work'],
    context_before: 'section is ',
    context_after: ',',
    category: 'tone',
    explanation: 'Softer and more constructive for a client email.',
    confidence: 'high',
  },
  {
    original: 'in order to',
    replacements: ['to'],
    context_before: 'but ',
    context_after: ' move',
    category: 'clarity',
    explanation: 'Shorter, same meaning.',
    confidence: 'high',
  },
  {
    original: 'a invite',
    replacements: ['an invite'],
    context_before: 'send ',
    context_after: '.',
    category: 'grammar',
    explanation: 'Use "an" before a vowel sound.',
    confidence: 'high',
  },
];

const REWRITE = [
  'Hi Priya,\n\n',
  'Thank you for sending the proposal yesterday. I have read it twice, and I think it is a really strong start. ',
  'The budget section needs some work, but we can refine it together to keep things moving.\n\n',
  'Please let me know what time suits you next week, and I will send an invitation.\n\n',
  'Best regards,\nAlex',
];

const SCENARIO: MockScenarioInput = {
  testKey: { ok: true },
  check: { issues: ISSUES, inTokens: 900, outTokens: 140 },
  rewrite: { chunks: REWRITE, inTokens: 700, outTokens: 260 },
};

/** Save the whole page, one element, or the part of the page that holds all `targets` with a margin. */
async function shoot(page: Page, name: string, targets: Locator[] = []): Promise<void> {
  if (!SHOTS) return;
  await mkdir(OUT, { recursive: true });
  const file = path.join(OUT, `${name}.png`);
  if (targets.length === 0) {
    await page.screenshot({ path: file, animations: 'disabled', fullPage: true });
    return;
  }
  if (targets.length === 1) {
    await targets[0]?.screenshot({ path: file, animations: 'disabled' });
    return;
  }
  const boxes = await Promise.all(targets.map((t) => t.boundingBox()));
  const shown = boxes.filter((b): b is NonNullable<typeof b> => b !== null);
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  const pad = 16;
  const left = Math.max(0, Math.min(...shown.map((b) => b.x)) - pad);
  const top = Math.max(0, Math.min(...shown.map((b) => b.y)) - pad);
  const right = Math.min(viewport.width, Math.max(...shown.map((b) => b.x + b.width)) + pad);
  const bottom = Math.min(viewport.height, Math.max(...shown.map((b) => b.y + b.height)) + pad);
  await page.screenshot({
    path: file,
    animations: 'disabled',
    clip: { x: left, y: top, width: right - left, height: bottom - top },
  });
}

/** The middle of the first `word` in `field`. */
async function pointAt(field: Locator, word: string): Promise<{ x: number; y: number }> {
  const point = await field.evaluate((el, w) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(w) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + w.length);
      const box = range.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
    return null;
  }, word);
  if (!point) throw new Error(`"${word}" is not in the field`);
  return point;
}

test('USAGE.md pictures: first run, live checks, rewrite, Google Docs, popup and Options', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(120_000);
  await serveFixtures(context);
  await setScenario(SCENARIO);

  // Section 3: first run. The key, then the sites (Chrome's prompt allowed beforehand).
  const welcome = await installedOptionsPage(context);
  await welcome.setViewportSize({ width: 900, height: 1000 });
  const card = welcome.getByTestId('welcome');
  await welcome.getByLabel('API key', { exact: true }).fill('sk-ant-api03-your-key-goes-here');
  await welcome.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(welcome.getByTestId('key-state')).toHaveAttribute('data-state', 'valid');
  await shoot(welcome, 'first-run-key', [card]);

  for (const pattern of [
    'https://mail.google.com/*',
    'https://claude.ai/*',
    'https://www.linkedin.com/*',
    'https://app.slack.com/*',
  ]) {
    await preapprove(context, extensionId, pattern);
  }
  await welcome.bringToFront();
  await welcome.getByRole('button', { name: 'Next' }).click();
  for (const name of [/^Gmail/, /^LinkedIn/, /^claude\.ai/, /^Slack \(web\)/]) {
    await welcome.getByRole('checkbox', { name }).check();
  }
  await shoot(welcome, 'first-run-sites', [card]);
  await welcome.getByRole('button', { name: 'Next' }).click();
  await expect(welcome.getByTestId('welcome-step')).toHaveAttribute('data-step', 'budget');
  await welcome.getByRole('button', { name: 'Next' }).click();
  await expect(welcome.getByTestId('welcome-step')).toHaveAttribute('data-step', 'done');

  // Section 4: Options → Sites, with the sites just chosen.
  const options = await context.newPage();
  await options.setViewportSize({ width: 900, height: 1000 });
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const sites = options.locator('section[aria-labelledby="sites-heading"]');
  await expect(sites).toContainText('Gmail');
  await expect(sites).toContainText('LinkedIn');
  await shoot(options, 'options-sites', [sites]);

  // Section 4: live checks on a site you turned on.
  await enableSite(context, extensionId, MAIL);
  const mail = await context.newPage();
  await mail.setViewportSize({ width: 1000, height: 1100 });
  await mail.goto(`${MAIL}/compose.html`);
  await expect.poll(() => nibRunning(serviceWorker, mail)).toBe(true);
  const compose = mail.locator('section.compose');
  const body = mail.locator('#body');
  // A keystroke and its undo: a pause after typing starts the check.
  await body.locator('div').nth(4).click();
  await mail.keyboard.press('End');
  await mail.keyboard.type(' ');
  await mail.keyboard.press('Backspace');
  const badge = mail.getByTestId('nib-badge');
  await expect(badge).toHaveText('5', { timeout: 15_000 });
  await shoot(mail, 'live-underlines', [compose]);

  const where = await pointAt(body, 'realy');
  await mail.mouse.move(where.x, where.y);
  const suggestion = mail.getByTestId('nib-card');
  await expect(suggestion).toBeVisible();
  await expect(suggestion).toContainText('really');
  await shoot(mail, 'card', [compose, suggestion]);
  await mail.mouse.move(980, 1080);
  await expect(suggestion).toBeHidden();

  await badge.click();
  const panel = mail.getByTestId('nib-panel');
  await expect(mail.getByTestId('nib-issues')).toContainText('5 suggestions');
  await expect(mail.getByTestId('nib-fix-all')).toHaveText('Fix all (3)');
  await shoot(mail, 'badge-panel', [compose, panel]);

  await mail.getByRole('button', { name: 'Professional' }).click();
  await expect(panel).toHaveAttribute('data-phase', 'done');
  await expect(mail.getByTestId('nib-output')).toContainText('Best regards');
  await shoot(mail, 'rewrite', [compose, panel]);
  await mail.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(mail.getByTestId('nib-status')).toHaveText('Replaced.');
  await expect(body).toContainText('Thank you for sending the proposal yesterday.');

  // Section 6: the popup for that tab (the E2E build opens it as a page).
  const tabId = await serviceWorker.evaluate(
    async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)?.id ?? -1,
    mail.url(),
  );
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
  await expect(popup.getByTestId('nib-popup-site')).toContainText('mail.nib.test');
  await expect(popup.getByTestId('nib-popup-spend-day')).toBeVisible();
  // The debug toggle is in test builds only, not in the build you install.
  await popup.addStyleTag({
    content: '[data-testid="nib-popup-debug"] { display: none !important; }',
  });
  await shoot(popup, 'popup');

  // Section 4: Google Docs, one hotkey and one paste.
  await serveCanvasEditor(context);
  await setScenario({
    ...SCENARIO,
    rewrite: {
      chunks: ['I have an apple. The meeting is tomorrow.'],
      inTokens: 300,
      outTokens: 60,
    },
  });
  await grantOrigin(context, extensionId, DOCS);
  const doc = await context.newPage();
  await doc.setViewportSize({ width: 1200, height: 520 });
  await doc.goto(DOC_URL);
  await copyAll(doc);
  expect(await pressCommand(serviceWorker, doc)).toBe('injected');
  const pasteInto = doc.getByTestId('nib-panel');
  await expect(pasteInto).toHaveAttribute('data-scope', 'clipboard');
  await doc.keyboard.press('ControlOrMeta+V');
  await pasteInto.getByRole('button', { name: 'Polish' }).click();
  await expect(pasteInto).toHaveAttribute('data-phase', 'done');
  await expect(pasteInto.getByTestId('nib-output')).toHaveText(
    'I have an apple. The meeting is tomorrow.',
  );
  await shoot(doc, 'google-docs', [doc.locator('body'), pasteInto]);

  // Sections 7 and 8: Budget, Usage and the checking engine.
  await options.bringToFront();
  await options.reload();
  for (const [id, name] of [
    ['budget', 'options-budget'],
    ['usage', 'options-usage'],
    ['engine', 'options-engine'],
  ] as const) {
    const section = options.locator(`section[aria-labelledby="${id}-heading"]`);
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    await shoot(options, name, [section]);
  }
  await expect(options.locator('section[aria-labelledby="usage-heading"]')).toContainText(
    'claude-opus-5-5',
  );
});
