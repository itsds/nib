import type { Page, Worker } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { UnderlineInfo } from '../../src/content/test-hook';
import { expect, test } from './fixtures';
import { TEH, type MockIssue } from './live-helpers';
import { openSite, pressCommand, serveFixtures, topHook } from './sites';

/**
 * Accessibility pass (docs/PLAN.md task 5.4, USR-10).
 *
 * - Every screen and every state of Nib's own UI on a page passes axe-core's
 *   WCAG 2.2 A and AA rules (labels, roles, names, contrast), in the light
 *   and the dark theme.
 * - Keyboard only: every control can be reached, focus is never trapped
 *   (Esc always leaves a card or the panel) and never lost (it is always in
 *   Nib's UI or back in your text, never on the page's body).
 */

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

interface Violation {
  id: string;
  impact: string | null;
  targets: string[];
}

/**
 * axe-core's violations. `nibOnly` keeps those inside Nib's layer (its
 * shadow root is open in E2E builds), so a fixture page's own markup doesn't
 * count.
 */
async function audit(page: Page, nibOnly = false): Promise<Violation[]> {
  await page.evaluate(AXE);
  const violations = await page.evaluate(async (tags) => {
    const axe = (window as unknown as { axe: { run(...a: unknown[]): Promise<AxeResult> } }).axe;
    interface AxeResult {
      violations: { id: string; impact: string | null; nodes: { target: unknown[] }[] }[];
    }
    const result = await axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      targets: v.nodes.map((n) => JSON.stringify(n.target)),
    }));
  }, TAGS);
  if (!nibOnly) return violations;
  return violations
    .map((v) => ({ ...v, targets: v.targets.filter((t) => t.startsWith('[["nib-root"')) }))
    .filter((v) => v.targets.length > 0);
}

/** Where focus is: an element of the page, or of Nib's layer, by a short description. */
async function focus(page: Page): Promise<string> {
  return page.evaluate(() => {
    const describe = (el: Element) =>
      el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}:${(el.textContent ?? '').trim()}`;
    const active = document.activeElement;
    if (!active || active === document.body) return 'body';
    if (active.tagName === 'NIB-ROOT') {
      const inner = active.shadowRoot?.activeElement;
      return inner ? `nib ${describe(inner)}` : 'nib';
    }
    return describe(active);
  });
}

const HAS: MockIssue = {
  original: 'has',
  replacements: ['have'],
  context_before: '',
  context_after: '',
  category: 'grammar',
  explanation: 'Use "have" with "I".',
  confidence: 'high',
};
const WORDY: MockIssue = {
  original: 'in order to',
  replacements: ['to'],
  context_before: '',
  context_after: '',
  category: 'clarity',
  explanation: 'Shorter.',
  confidence: 'high',
};

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function chat(
  setup: Parameters<typeof openSite>[0],
  text = 'I has teh plan in order to win',
): Promise<{ page: Page; sw: Worker }> {
  const page = await openSite(setup, 'chat', ['I have the plan to win.']);
  await setup.setScenario({
    check: { issues: [TEH, HAS, WORDY] },
    rewrite: { chunks: ['I have the plan ', 'to win.'] },
  });
  await page.locator('#composer').click();
  await page.keyboard.type(text);
  await expect(page.getByTestId('nib-badge')).toHaveAttribute('data-state', 'issues');
  return { page, sw: setup.serviceWorker };
}

async function underline(sw: Worker, page: Page, original: string): Promise<UnderlineInfo> {
  const { drawn } = await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines');
  const found = drawn.find((d) => d.original === original);
  if (!found) throw new Error(`no underline on ${original}`);
  return found;
}

test("USR-10: Nib's pages pass axe (WCAG 2.2 AA) in the light and the dark theme", async ({
  context,
  extensionId,
  openOptions,
}) => {
  const options = await openOptions();
  const pages = ['options.html', 'options.html#welcome', 'popup.html', 'practice.html'];
  for (const scheme of ['light', 'dark'] as const) {
    for (const path of pages) {
      const page = path === 'options.html' ? options : await context.newPage();
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`chrome-extension://${extensionId}/${path}`);
      await expect(page.locator('main')).toBeVisible();
      expect(await audit(page), `${path} (${scheme})`).toEqual([]);
      if (page !== options) await page.close();
    }
  }
});

test("USR-10: Nib's UI on a page passes axe in every state: Badge, card, panel, error, toast", async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const setup = { context, extensionId, serviceWorker, setScenario };
  const { page, sw } = await chat(setup);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // The Badge with a count.
    expect(await audit(page, true), `badge (${scheme})`).toEqual([]);
    // A hover card.
    const { box } = await underline(sw, page, 'teh');
    await page.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    await expect(page.getByTestId('nib-card')).toBeVisible();
    expect(await audit(page, true), `hover card (${scheme})`).toEqual([]);
    await page.mouse.move(1, 1);
    await expect(page.getByTestId('nib-card')).toHaveCount(0);
    // A focused card.
    expect(await pressCommand(sw, page, 'next-issue')).toBe('shown');
    await expect(page.getByTestId('nib-card')).toHaveAttribute('data-focused', 'true');
    expect(await audit(page, true), `focused card (${scheme})`).toEqual([]);
    await page.keyboard.press('Escape');
    // The panel with the suggestions, then a finished rewrite.
    await pressCommand(sw, page);
    const panel = page.getByTestId('nib-panel');
    await expect(panel.getByTestId('nib-issues')).toBeVisible();
    expect(await audit(page, true), `panel (${scheme})`).toEqual([]);
    await panel.getByRole('button', { name: 'Polish' }).click();
    await expect(panel).toHaveAttribute('data-phase', 'done');
    await panel.getByLabel('Show changes').check();
    expect(await audit(page, true), `panel done (${scheme})`).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  }
  // An error, and a toast.
  await page.emulateMedia({ colorScheme: 'light' });
  await setScenario({ check: { issues: [TEH, HAS, WORDY] }, rewrite: { error: 'OVERLOADED' } });
  await page.locator('#composer').click();
  await pressCommand(sw, page);
  const panel = page.getByTestId('nib-panel');
  await panel.getByRole('button', { name: 'Polish' }).click();
  await expect(panel.getByTestId('nib-error')).toBeVisible();
  expect(await audit(page, true), 'panel error').toEqual([]);
  await page.keyboard.press('Escape');
  await expect.poll(() => focus(page)).toBe('#composer');
  expect(await pressCommand(sw, page, 'next-issue')).toBe('shown');
  await expect.poll(() => focus(page)).toMatch(/^nib button/);
  // Tab cycles through the card's buttons to "Turn off …".
  for (let i = 0; i < 4 && !(await focus(page)).startsWith('nib button:Turn off'); i += 1) {
    await page.keyboard.press('Tab');
  }
  await expect.poll(() => focus(page)).toMatch(/^nib button:Turn off/);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('nib-toast')).toBeVisible();
  expect(await audit(page, true), 'toast').toEqual([]);
});

test('USR-10: the card names itself, its fix and its reason for a screen reader', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const { page, sw } = await chat({ context, extensionId, serviceWorker, setScenario });
  expect(await pressCommand(sw, page, 'next-issue')).toBe('shown');
  const card = page.getByRole('dialog', { name: 'Grammar suggestion' });
  await expect(card).toBeVisible();
  // The reason is the dialog's description, so it is read with the name.
  await expect(card).toHaveAccessibleDescription('Use "have" with "I".');
  await expect(card.getByRole('button', { name: 'Replace “has” with “have”' })).toBeFocused();
  await expect(page.getByTestId('nib-badge')).toHaveAccessibleName('Nib: 3 suggestions');
  // The underlines are drawing only: hidden from assistive tech.
  expect(
    await page.evaluate(() =>
      document
        .querySelector('nib-root')
        ?.shadowRoot?.querySelector('.nib-underlines')
        ?.getAttribute('aria-hidden'),
    ),
  ).toBe('true');
  // The editor keeps its own semantics: Nib adds nothing to it.
  expect(
    await page.locator('#composer').evaluate((el) => el.getAttributeNames().sort().join(' ')),
  ).toBe('id placeholder rows');
});

test('USR-10: keyboard only, a card never loses focus: Dismiss, Add to dictionary and Turn off give it back to your text', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const { page, sw } = await chat({ context, extensionId, serviceWorker, setScenario });
  await page.keyboard.press('Home');
  for (const [presses, action] of [
    [1, 'Dismiss'],
    [2, 'Add to dictionary'],
    [2, 'Turn off'],
  ] as const) {
    const caret = await page
      .locator('#composer')
      .evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
    expect(await pressCommand(sw, page, 'next-issue')).toBe('shown');
    const card = page.getByTestId('nib-card');
    await expect(card).toHaveAttribute('data-focused', 'true');
    // The card takes focus once it is placed, on its first fix.
    await expect.poll(() => focus(page)).toMatch(/^nib button/);
    for (let i = 0; i < presses; i += 1) await page.keyboard.press('Tab');
    await expect.poll(() => focus(page)).toContain(`nib button:${action}`);
    await page.keyboard.press('Enter');
    await expect(card).toHaveCount(0);
    // Back in the text, with the caret where it was.
    expect(await focus(page)).toBe('#composer');
    expect(
      await page.locator('#composer').evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
    ).toBe(caret);
    // Nothing was sent: Enter went to the card, not the chat app.
    await expect(page.locator('#count')).toHaveText('0');
  }
});

test('USR-10: keyboard only, the panel: every control in Tab order, Polish, Replace, then the hotkey closes it', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const { page, sw } = await chat({ context, extensionId, serviceWorker, setScenario });
  await pressCommand(sw, page);
  const panel = page.getByTestId('nib-panel');
  await expect(panel).toBeVisible();
  // Focus starts in the panel, on the first control after the suggestions.
  await expect.poll(() => focus(page)).toMatch(/^nib button/);
  // Tab walks forward and Shift+Tab back through every control of the
  // panel, then out of it: focus is never stuck in the panel.
  const start = await focus(page);
  const seen: string[] = [];
  for (const key of ['Tab', 'Shift+Tab']) {
    await panel.getByRole('button', { name: start.replace('nib button:', '') }).focus();
    let left = false;
    for (let i = 0; i < 30 && !left; i += 1) {
      const at = await focus(page);
      if (at.startsWith('nib ')) seen.push(at);
      else left = true;
      await page.keyboard.press(key);
    }
    expect(left, `${key} leaves the panel`).toBe(true);
  }
  // Copy, Replace and the other result buttons come with a result.
  // Close shows "×".
  for (const name of ['×', 'Fix all (2)', 'Fix only', 'Polish', 'Custom…']) {
    expect(
      seen.some((s) => s.includes(`:${name}`)),
      `${name} in ${seen.join(' | ')}`,
    ).toBe(true);
  }
  // Esc from the panel: focus back in the text.
  await pressCommand(sw, page);
  await expect(panel).toHaveCount(0);
  await pressCommand(sw, page);
  await expect(panel).toBeVisible();
  await expect.poll(() => focus(page)).toMatch(/^nib button/);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect(await focus(page)).toBe('#composer');

  // Polish and Replace with the keyboard.
  await pressCommand(sw, page);
  await panel.getByRole('button', { name: 'Polish' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel).toHaveAttribute('data-phase', 'done');
  // A screen reader hears that the rewrite is ready.
  await expect(panel.getByTestId('nib-status')).toHaveText('Rewrite ready.');
  await panel.getByRole('button', { name: 'Replace', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#composer')).toHaveValue('I have the plan to win.');
  // Focus is back in the text (Ctrl+Z works); the hotkey closes the panel.
  await expect.poll(() => focus(page)).toBe('#composer');
  await pressCommand(sw, page);
  await expect(panel).toHaveCount(0);
  expect(await focus(page)).toBe('#composer');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#composer')).toHaveValue('I has teh plan in order to win');
});

test('RWR-18: keyboard only, the button you pressed goes and focus stays in the panel: a mode while it runs, Cancel, Retry', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const { page, sw } = await chat({ context, extensionId, serviceWorker, setScenario });
  const panel = page.getByTestId('nib-panel');
  const polish = /^nib button:Polish$/;

  // A rewrite that takes a while: Polish keeps focus while it runs, and
  // pressing it again does nothing.
  await setScenario({ delayMs: 3_000, rewrite: { chunks: ['I have the plan to win.'] } });
  await pressCommand(sw, page);
  await panel.getByRole('button', { name: 'Polish' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('button', { name: 'Cancel' })).toBeVisible();
  expect(await focus(page)).toMatch(polish);
  await expect(panel.getByRole('button', { name: 'Polish' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  // Cancel goes once pressed: focus moves to the mode you chose.
  await panel.getByRole('button', { name: 'Cancel' }).focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Cancelled. Nothing was changed.')).toBeVisible();
  await expect.poll(() => focus(page)).toMatch(polish);

  // An error's Retry goes once pressed, and comes back with the same error.
  await setScenario({ rewrite: { chunks: [], error: 'OVERLOADED' } });
  await page.keyboard.press('Enter');
  const error = panel.getByTestId('nib-error');
  await expect(error).toBeVisible();
  await error.getByRole('button', { name: 'Retry' }).focus();
  await page.keyboard.press('Enter');
  await expect(error).toBeVisible();
  await expect.poll(() => focus(page)).toMatch(polish);
  // Esc still reaches Nib: the panel closes and focus is back in the text.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect(await focus(page)).toBe('#composer');
});

test('USR-10: keyboard only, the suggestion list: Fix all, and a suggestion opens its focused card', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const { page, sw } = await chat({ context, extensionId, serviceWorker, setScenario });
  await pressCommand(sw, page);
  const panel = page.getByTestId('nib-panel');
  // A suggestion in the list opens its card, with focus.
  // Named by what it shows (WCAG 2.5.3), the category and the reason included.
  const wordy = panel.getByTestId('nib-issue').filter({ hasText: 'in order to' });
  await expect(wordy).toHaveAccessibleName('Clarity: in order to, change to to. Shorter.');
  await wordy.focus();
  await page.keyboard.press('Enter');
  const card = page.getByTestId('nib-card');
  await expect(card).toHaveAttribute('data-focused', 'true');
  await expect.poll(() => focus(page)).toBe('nib button:to');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  expect(await focus(page)).toBe('#composer');
  // Fix all from the keyboard: the text is fixed and focus is in it.
  await pressCommand(sw, page);
  await panel.getByTestId('nib-fix-all').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#composer')).toHaveValue('I have the plan in order to win');
  await expect.poll(() => focus(page)).not.toBe('body');
});
