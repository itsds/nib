import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { ENABLED, openFixture, serveFixtures } from './sites';

/**
 * Nib's text model in real Chrome (tasks 2.1 to 2.3): the lab fixture runs
 * extract, normalise, ranges and the textarea mirror in the page, and these
 * tests compare them with Chrome's own layout and caret positions.
 */

type Rect = { left: number; top: number; right: number; bottom: number };

interface Lab {
  text(selector: string): { dom: string; model: string };
  span(selector: string, needle: string): { text: string; rects: Rect[] };
  mirror(selector: string, needle: string): { start: number; rects: Rect[] };
}

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

async function openLab(context: BrowserContext): Promise<Page> {
  const page = await openFixture(context, ENABLED, 'lab');
  await page.waitForFunction(() => 'nibLab' in window);
  return page;
}

async function call<K extends keyof Lab>(
  page: Page,
  method: K,
  ...args: Parameters<Lab[K]>
): Promise<ReturnType<Lab[K]>> {
  const result: unknown = await page.evaluate(
    ([name, rest]) => {
      const lab = (window as unknown as { nibLab: Record<string, (...a: unknown[]) => unknown> })
        .nibLab;
      return lab[name]?.(...rest);
    },
    [method, args] as const,
  );
  return result as ReturnType<Lab[K]>;
}

/** Chrome's own rects for `needle` in the element, from a Range on its text node. */
function chromeRects(page: Page, selector: string, needle: string): Promise<Rect[]> {
  return page.evaluate(
    ([sel, word]) => {
      const root = document.querySelector(sel);
      const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node as Text).data.indexOf(word);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + word.length);
        return Array.from(range.getClientRects(), (r) => ({
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
        }));
      }
      throw new Error(`no ${word}`);
    },
    [selector, needle] as const,
  );
}

/** Where Chrome would put the caret for a click at (x, y): the field and the offset in its value. */
function caretAt(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => {
      const caret = document.caretPositionFromPoint(px, py);
      return { id: (caret?.offsetNode as Element | null)?.id ?? null, offset: caret?.offset ?? -1 };
    },
    [x, y] as const,
  );
}

function expectClose(actual: Rect[], expected: Rect[], tolerance = 0.5): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((rect, i) => {
    const want = expected[i] as Rect;
    for (const key of ['left', 'top', 'right', 'bottom'] as const) {
      expect(Math.abs(rect[key] - want[key]), `${key} of rect ${i}`).toBeLessThanOrEqual(tolerance);
    }
  });
}

test('TXT-01, TXT-02, TXT-04, TXT-06: a rich editor in Chrome — blocks, nbsp, emoji and accents map exactly', async ({
  context,
}) => {
  const page = await openLab(context);
  const { dom, model } = await call(page, 'text', '#rich');
  expect(dom).toBe(
    'i has a apple.\u00a0Their going\nEmoji 👍🏽 and 👨\u200d👩\u200d👧 family, café and cafe\u0301.',
  );
  expect(model).toBe(
    'i has a apple. Their going\nEmoji 👍🏽 and 👨\u200d👩\u200d👧 family, café and café.',
  );

  const apple = await call(page, 'span', '#rich', 'apple');
  expect(apple.text).toBe('apple');
  expectClose(apple.rects, await chromeRects(page, '#rich', 'apple'));

  // Emoji are never split: the whole family sequence is one span.
  const family = await call(page, 'span', '#rich', '👨\u200d👩\u200d👧');
  expect(family.text).toBe('👨\u200d👩\u200d👧');
  // The decomposed é maps back to both of its code points on the page.
  expect((await call(page, 'span', '#rich', 'café.')).text).toBe('cafe\u0301.');
});

test('TXT-18, TXT-20: list items and table cells are lines of their own; an emoji image is one character, measured where Chrome draws it', async ({
  context,
}) => {
  const page = await openLab(context);
  const { model } = await call(page, 'text', '#blocks');
  expect(model).toBe('first item\nsecond item\na cell\nb cell\nhi \ufffc!');

  const cell = await call(page, 'span', '#blocks', 'b cell');
  expectClose(cell.rects, await chromeRects(page, '#blocks', 'b cell'));

  // The image is one opaque character, and its box is the image's own.
  const smile = await call(page, 'span', '#blocks', '\ufffc');
  const img = await page.locator('#smile').evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    return { left, top, right, bottom };
  });
  expect(smile.rects.length).toBeGreaterThan(0);
  const box = {
    left: Math.min(...smile.rects.map((r) => r.left)),
    top: Math.min(...smile.rects.map((r) => r.top)),
    right: Math.max(...smile.rects.map((r) => r.right)),
    bottom: Math.max(...smile.rects.map((r) => r.bottom)),
  };
  expect(box.left).toBeLessThanOrEqual(img.left + 2);
  expect(box.right).toBeGreaterThanOrEqual(img.right - 2);
  expect(box.right - box.left).toBeLessThan(img.right - img.left + 8);
});

test('TXT-14: right-to-left and mixed text maps in logical order; each word lands where Chrome draws it', async ({
  context,
}) => {
  const page = await openLab(context);
  const { model } = await call(page, 'text', '#rtl');
  expect(model).toBe('Hello שלום world مرحبا end. עברית mixed 123.');
  for (const word of ['שלום', 'مرحبا', 'עברית', 'world', '123']) {
    const span = await call(page, 'span', '#rtl', word);
    expect(span.text).toBe(word);
    expect(span.rects.length).toBeGreaterThan(0);
    expectClose(span.rects, await chromeRects(page, '#rtl', word));
  }
});

test('mirror: a word in a textarea is measured where Chrome puts the caret, before and after scrolling', async ({
  context,
}) => {
  const page = await openLab(context);
  const field = page.locator('#ta');
  /** The field's content area, in viewport coordinates. */
  const inner = () =>
    field.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { top: rect.top + el.clientTop, bottom: rect.top + el.clientTop + el.clientHeight };
    });
  const check = async (needle: string) => {
    let measured = await call(page, 'mirror', '#ta', needle);
    const box = await inner();
    const firstTop = (measured.rects[0] as Rect).top;
    if (firstTop < box.top || (measured.rects.at(-1) as Rect).bottom > box.bottom) {
      // Off screen with this font: scroll it into view. The mirror follows the scroll.
      await field.evaluate(
        (el, dy) => {
          el.scrollTop += dy;
        },
        firstTop - box.top - 2,
      );
      measured = await call(page, 'mirror', '#ta', needle);
    }
    const { start, rects } = measured;
    expect(rects.length).toBeGreaterThan(0);
    const first = rects[0] as Rect;
    // Just inside the left edge of the first letter: the caret goes before it.
    const caret = await caretAt(page, first.left + 1, (first.top + first.bottom) / 2);
    expect(caret.id).toBe('ta');
    expect(caret.offset).toBe(start);
    // Just inside the right edge of the last letter: the caret goes after it.
    const last = rects.at(-1) as Rect;
    const end = await caretAt(page, last.right - 1, (last.top + last.bottom) / 2);
    expect(end.id).toBe('ta');
    expect(end.offset).toBe(start + needle.length);
  };
  await check('tomorow');
  // Words further down, on wrapped lines.
  await check('narrow');
  await check('target');
  // Scrolled to the end: the first line is above the field, as the mirror says.
  await field.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await check('Fifth');
  const top = await call(page, 'mirror', '#ta', 'tomorow');
  expect((top.rects[0] as Rect).bottom).toBeLessThan((await inner()).top);
});

test('mirror: a word in a single-line input, also when the input scrolls sideways', async ({
  context,
}) => {
  const page = await openLab(context);
  const check = async (needle: string) => {
    const { start, rects } = await call(page, 'mirror', '#in', needle);
    expect(rects).toHaveLength(1);
    const rect = rects[0] as Rect;
    const caret = await caretAt(page, rect.left + 1, (rect.top + rect.bottom) / 2);
    expect(caret.id).toBe('in');
    expect(caret.offset).toBe(start);
  };
  await check('tomorow');
  await page.locator('#in').evaluate((el: HTMLInputElement) => {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollLeft = el.scrollWidth;
  });
  await check('scrolls');
});
