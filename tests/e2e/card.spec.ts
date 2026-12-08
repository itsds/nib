import type { Locator, Page, Worker } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { openSite, pressCommand, serveFixtures, topHook } from './sites';

/**
 * The suggestion card (task 3.8) on the chat fixture: a Slack-style composer
 * on the window's bottom edge where Enter sends, and a note field at the top.
 * The mock engine flags "teh" (spelling), "becuase" (spelling) and "has"
 * (grammar).
 */

type Issue = NonNullable<NonNullable<MockScenarioInput['check']>['issues']>[number];
type Box = { left: number; top: number; right: number; bottom: number };

const TEH: Issue = {
  original: 'teh',
  replacements: ['the'],
  context_before: '',
  context_after: '',
  category: 'spelling',
  explanation: 'Looks like a typo.',
  confidence: 'high',
};
const BECAUSE: Issue = {
  original: 'becuase',
  replacements: ['because'],
  context_before: '',
  context_after: '',
  category: 'spelling',
  explanation: 'Looks like a typo.',
  confidence: 'high',
};
const HAS: Issue = {
  original: 'has',
  replacements: ['have'],
  context_before: '',
  context_after: '',
  category: 'grammar',
  explanation: 'Use "have" with "I".',
  confidence: 'high',
};

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

interface Chat {
  page: Page;
  sw: Worker;
  card: Locator;
  drawn: (field?: string) => Promise<UnderlineInfo[]>;
  /** Type into a field and wait until `count` underlines are drawn there. */
  write: (selector: string, text: string, count: number) => Promise<UnderlineInfo[]>;
  /** The middle of a drawn underline's word. */
  pointAt: (info: UnderlineInfo) => { x: number; y: number };
  focusedId: () => Promise<string | null>;
}

async function chat(setup: Parameters<typeof openSite>[0], issues: Issue[]): Promise<Chat> {
  const page = await openSite(setup, 'chat', []);
  await setup.setScenario({ check: { issues } });
  const sw = setup.serviceWorker;
  const drawn = async (field?: string) => {
    const { drawn: all } = await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines');
    return field ? all.filter((d) => d.field === field) : all;
  };
  return {
    page,
    sw,
    card: page.getByTestId('nib-card'),
    drawn,
    async write(selector, text, count) {
      await page.locator(selector).click();
      await page.keyboard.type(text);
      const field = selector.replace(/^#/, '');
      await expect.poll(async () => (await drawn(field)).length).toBe(count);
      return drawn(field);
    },
    pointAt: ({ box }) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }),
    focusedId: () => page.evaluate(() => document.activeElement?.id ?? null),
  };
}

async function cardBox(card: Locator): Promise<Box> {
  const box = await card.boundingBox();
  if (!box) throw new Error('the card is not shown');
  return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
}

/** The element focused inside Nib's (open, E2E-only) shadow root. */
async function focusedInCard(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const active = document.querySelector('nib-root')?.shadowRoot?.activeElement;
    return active instanceof HTMLElement ? (active.textContent ?? '') : null;
  });
}

async function settings(sw: Worker) {
  return sw.evaluate(
    async () =>
      (await chrome.storage.local.get('nib.settings'))['nib.settings'] as {
        dictionary: string[];
        categories: Record<string, boolean>;
      },
  );
}

test('USR-01, OVL-16: a card opens only on hover, never takes focus, and Enter still sends', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH]);
  const [teh] = await c.write('#composer', 'I saw teh cat today', 1);
  // USR-01: underlines alone never open anything.
  await c.page.waitForTimeout(700);
  await expect(c.card).toHaveCount(0);

  const point = c.pointAt(teh as UnderlineInfo);
  await c.page.mouse.move(point.x, point.y);
  await expect(c.card).toBeVisible();
  await expect(c.card).toHaveAttribute('data-focused', 'false');
  await expect(c.card).toHaveAttribute('aria-label', 'Spelling suggestion');
  await expect(c.card.getByText('Looks like a typo.')).toBeVisible();
  expect(await c.focusedId()).toBe('composer');

  // OVL-16: Enter goes to the chat app, which sends and clears.
  await c.page.keyboard.press('Enter');
  await expect(c.page.locator('#count')).toHaveText('1');
  await expect(c.page.locator('#composer')).toHaveValue('');
  // The text went, so its underline and card go too.
  await expect(c.card).toHaveCount(0);
  await expect.poll(async () => (await c.drawn('composer')).length).toBe(0);
});

test('OVL-16: pressing a card button keeps focus in the editor', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH, HAS]);
  const drawn = await c.write('#composer', 'I saw teh cat and i has a big brown dog', 2);
  const teh = drawn.find((d) => d.original === 'teh') as UnderlineInfo;
  const point = c.pointAt(teh);
  await c.page.mouse.move(point.x, point.y);
  await expect(c.card).toBeVisible();
  await c.card.getByTestId('nib-card-dismiss').click();
  await expect(c.card).toHaveCount(0);
  expect(await c.focusedId()).toBe('composer');
  // Enter still sends.
  await c.page.keyboard.press('Enter');
  await expect(c.page.locator('#count')).toHaveText('1');
});

test('OVL-13, TIM-07: a click opens the card and places the caret; Accept fixes, one Ctrl+Z restores', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH]);
  const [teh] = await c.write('#composer', 'I saw teh cat today', 1);
  const point = c.pointAt(teh as UnderlineInfo);
  await c.page.mouse.click(point.x, point.y);
  await expect(c.card).toBeVisible();
  // The caret went where you clicked: inside the word.
  const caret = await c.page.locator('#composer').evaluate((el) => {
    const ta = el as HTMLTextAreaElement;
    return ta.selectionStart;
  });
  expect(caret).toBeGreaterThanOrEqual(6);
  expect(caret).toBeLessThanOrEqual(9);

  await c.card.getByTestId('nib-card-fix').first().click();
  await expect(c.page.locator('#composer')).toHaveValue('I saw the cat today');
  await expect(c.card).toHaveCount(0);
  expect(await c.focusedId()).toBe('composer');
  await expect.poll(async () => (await c.drawn('composer')).length).toBe(0);

  // TIM-07: one undo brings the original back, and it is checked again.
  await c.page.keyboard.press('Control+z');
  await expect(c.page.locator('#composer')).toHaveValue('I saw teh cat today');
  await expect.poll(async () => (await c.drawn('composer')).length).toBe(1);
});

test('OVL-14: at the window edge the card flips above the word and stays inside the window', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH]);
  const viewport = c.page.viewportSize() as { width: number; height: number };

  // The composer is on the bottom edge: the card goes above the word.
  const [bottom] = await c.write('#composer', 'I saw teh cat today', 1);
  let point = c.pointAt(bottom as UnderlineInfo);
  await c.page.mouse.move(point.x, point.y);
  await expect(c.card).toHaveAttribute('data-side', 'above');
  let box = await cardBox(c.card);
  expect(box.bottom).toBeLessThanOrEqual((bottom as UnderlineInfo).box.top);
  expect(box.top).toBeGreaterThanOrEqual(0);

  // The note is at the top: the card goes below.
  await c.page.mouse.move(1, 1);
  await expect(c.card).toHaveCount(0);
  const [top] = await c.write('#note', 'Remember teh milk please', 1);
  point = c.pointAt(top as UnderlineInfo);
  await c.page.mouse.move(point.x, point.y);
  await expect(c.card).toHaveAttribute('data-side', 'below');
  box = await cardBox(c.card);
  expect(box.top).toBeGreaterThanOrEqual((top as UnderlineInfo).box.bottom);

  // A small window: still inside it.
  await c.page.setViewportSize({ width: 360, height: 300 });
  await expect
    .poll(async () => {
      const b = await cardBox(c.card).catch(() => null);
      return b !== null && b.left >= 0 && b.right <= 360 && b.top >= 0 && b.bottom <= 300;
    })
    .toBe(true);
  await c.page.setViewportSize(viewport);
});

test('OVL-15: next-issue opens a focused card; Tab cycles, Esc returns the caret, Enter applies', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH, BECAUSE]);
  await c.write('#composer', 'I saw teh cat becuase it ran', 2);
  await c.page.keyboard.press('Control+Home');

  expect(await pressCommand(c.sw, c.page, 'next-issue')).toBe('shown');
  await expect(c.card).toHaveAttribute('data-focused', 'true');
  await expect(c.card.getByTestId('nib-card-fix')).toHaveText('the');
  await expect.poll(() => focusedInCard(c.page)).toBe('the');

  // Tab cycles through the card's buttons and comes back round.
  const count = await c.card.locator('button').count();
  await c.page.keyboard.press('Tab');
  expect(await focusedInCard(c.page)).toBe('Dismiss');
  await c.page.keyboard.press('Shift+Tab');
  expect(await focusedInCard(c.page)).toBe('the');
  for (let i = 0; i < count; i += 1) await c.page.keyboard.press('Tab');
  expect(await focusedInCard(c.page)).toBe('the');

  // Esc: the card goes, focus and the caret are back where they were.
  await c.page.keyboard.press('Escape');
  await expect(c.card).toHaveCount(0);
  expect(await c.focusedId()).toBe('composer');
  expect(
    await c.page.locator('#composer').evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
  ).toBe(0);

  // Again, then once more from the open card: the next underline.
  expect(await pressCommand(c.sw, c.page, 'next-issue')).toBe('shown');
  await expect(c.card.getByTestId('nib-card-fix')).toHaveText('the');
  expect(await pressCommand(c.sw, c.page, 'next-issue')).toBe('shown');
  await expect(c.card.getByTestId('nib-card-fix')).toHaveText('because');
  await expect.poll(() => focusedInCard(c.page)).toBe('because');

  // Enter applies the focused fix; the chat app doesn't see it, so nothing is sent.
  await c.page.keyboard.press('Enter');
  await expect(c.page.locator('#composer')).toHaveValue('I saw teh cat because it ran');
  await expect(c.card).toHaveCount(0);
  expect(await c.focusedId()).toBe('composer');
  await expect(c.page.locator('#count')).toHaveText('0');
});

test('USR-03: Add to dictionary removes the underlines at once in every field and saves the word', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH]);
  await c.write('#note', 'Remember teh milk please', 1);
  const [teh] = await c.write('#composer', 'I saw teh cat today', 1);
  const point = c.pointAt(teh as UnderlineInfo);
  await c.page.mouse.move(point.x, point.y);
  await c.card.getByTestId('nib-card-dictionary').click();
  await expect(c.card).toHaveCount(0);
  // At once: within a frame or two, in both fields.
  await expect.poll(async () => (await c.drawn()).length, { timeout: 500 }).toBe(0);
  await expect.poll(async () => (await settings(c.sw)).dictionary).toContain('teh');

  // It stays gone after the settings reach the page and it checks again.
  await c.page.keyboard.type(' again');
  await c.page.waitForTimeout(1_500);
  expect(await c.drawn()).toEqual([]);
});

test('USR-02: Turn off this type hides that type everywhere; Dismiss hides one suggestion', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH, HAS]);
  const drawn = await c.write('#composer', 'I saw teh cat and i has a big brown dog', 2);
  const teh = drawn.find((d) => d.original === 'teh') as UnderlineInfo;
  const point = c.pointAt(teh);
  await c.page.mouse.move(point.x, point.y);
  await expect(c.card.getByTestId('nib-card-off')).toHaveText('Turn off spelling');
  await c.card.getByTestId('nib-card-off').click();
  await expect(c.page.getByTestId('nib-toast')).toContainText('Spelling checks are off');
  await expect.poll(async () => (await c.drawn()).map((d) => d.original)).toEqual(['has']);
  await expect.poll(async () => (await settings(c.sw)).categories.spelling).toBe(false);

  // Dismiss: that suggestion goes, and stays gone when the field is checked again.
  const [has] = await c.drawn('composer');
  const at = c.pointAt(has as UnderlineInfo);
  await c.page.mouse.move(at.x, at.y);
  await expect(c.card).toHaveAttribute('aria-label', 'Grammar suggestion');
  // Add to dictionary is for spelling only.
  await expect(c.card.getByTestId('nib-card-dictionary')).toHaveCount(0);
  await c.card.getByTestId('nib-card-dismiss').click();
  await expect.poll(async () => (await c.drawn()).length).toBe(0);
  await c.page.keyboard.press('End');
  await c.page.keyboard.type(' now');
  await c.page.waitForTimeout(1_500);
  expect(await c.drawn()).toEqual([]);
});

test('APL-01: Accept after the text changed changes nothing and says it is rechecking', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario }, [TEH]);
  const [teh] = await c.write('#composer', 'I saw teh cat today', 1);
  const point = c.pointAt(teh as UnderlineInfo);
  await c.page.mouse.move(point.x, point.y);
  await expect(c.card).toBeVisible();
  // A site script changes the word without an input event.
  await c.page.locator('#composer').evaluate((el) => {
    (el as HTMLTextAreaElement).value = 'I saw tha cat today';
  });
  await c.card.getByTestId('nib-card-fix').first().click();
  await expect(c.page.getByTestId('nib-toast')).toHaveText('Text changed — rechecking');
  await expect(c.page.locator('#composer')).toHaveValue('I saw tha cat today');
  await expect(c.card).toHaveCount(0);
});
