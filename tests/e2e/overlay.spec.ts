import type { Page, Worker } from '@playwright/test';
import type { AdapterInfo, LiveInfo, UnderlineInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { openSite, serveFixtures, topHook } from './sites';

/**
 * The underline overlay (task 3.6) on the layout torture fixture, with the
 * mock engine flagging every "teh". The layout accuracy test (docs/TESTING.md
 * section 4) compares each drawn underline with the word's own
 * `Range.getClientRects()`: within 2 px, at zoom 67/100/150%, after scrolling
 * the page and the inner containers, inside a transformed parent and after a
 * compose window finishes animating.
 */

type Issue = NonNullable<NonNullable<MockScenarioInput['check']>['issues']>[number];
type Box = { left: number; top: number; right: number; bottom: number };

const TEH: Issue = {
  original: 'teh',
  replacements: ['the'],
  context_before: '',
  context_after: '',
  category: 'spelling',
  explanation: 'Spelling.',
  confidence: 'high',
};

const TOLERANCE = 2;

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

interface Torture {
  page: Page;
  sw: Worker;
  /** Click into a field and wait for its live checking to find `count` issues. */
  focus: (selector: string, count?: number) => Promise<number>;
  drawn: (field?: string) => Promise<UnderlineInfo[]>;
}

async function torture(
  setup: Parameters<typeof openSite>[0],
  issues: Issue[] = [TEH],
): Promise<Torture> {
  const page = await openSite(setup, 'layout-torture', []);
  await setup.setScenario({ check: { issues } });
  const sw = setup.serviceWorker;
  const drawn = async (field?: string) => {
    const { drawn: all } = await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines');
    return field ? all.filter((d) => d.field === field) : all;
  };
  return {
    page,
    sw,
    drawn,
    async focus(selector, count = 1) {
      await page.locator(selector).click();
      let index = -1;
      await expect
        .poll(async () => {
          const found = await topHook<AdapterInfo | null>(sw, page, 'find', selector);
          index = found?.index ?? -1;
          if (index < 0) return 0;
          const live = await topHook<LiveInfo | null>(sw, page, 'live', index);
          return live?.issues.length ?? 0;
        })
        .toBeGreaterThanOrEqual(count);
      return index;
    },
  };
}

/** The underline elements in Nib's (open, E2E-only) shadow root, as the page lays them out. */
async function underlineBoxes(page: Page): Promise<(Box & { id: string })[]> {
  return page.evaluate(() => {
    const root = document.querySelector('nib-root')?.shadowRoot;
    return [...(root?.querySelectorAll<HTMLElement>('.nib-ul') ?? [])].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: el.dataset.id ?? '',
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      };
    });
  });
}

/** Every line rect of every occurrence of `word` in the field, from the page's own Ranges. */
async function wordRects(page: Page, selector: string, word: string): Promise<Box[]> {
  return page.evaluate(
    ([sel, w]) => {
      const el = document.querySelector(sel as string);
      if (!el) return [];
      const out: Box[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (
        let node = walker.nextNode() as Text | null;
        node;
        node = walker.nextNode() as Text | null
      ) {
        for (
          let at = node.data.indexOf(w as string);
          at >= 0;
          at = node.data.indexOf(w as string, at + 1)
        ) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + (w as string).length);
          for (const r of range.getClientRects()) {
            if (r.width > 0.5)
              out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
          }
        }
      }
      return out;
    },
    [selector, word],
  );
}

/**
 * Why the drawn underlines are wrong, if they are: each must sit under its
 * word, within 2 px on both sides and at the word's bottom.
 */
async function layoutProblems(t: Torture, field: string, atLeast = 1): Promise<string[]> {
  const drawn = await t.drawn(field);
  if (drawn.length < atLeast) return [`${drawn.length} underlines drawn in #${field}`];
  const boxes = await underlineBoxes(t.page);
  const problems: string[] = [];
  for (const d of drawn) {
    if (d.at !== d.original) problems.push(`${d.key} covers "${d.at}"`);
    const el = boxes.find((b) => b.id === d.key);
    if (!el) {
      problems.push(`${d.key} has no element`);
      continue;
    }
    const words = await wordRects(t.page, `#${field}`, d.original);
    const word = words.find(
      (w) => Math.abs(w.bottom - el.bottom) <= TOLERANCE && w.right > el.left && w.left < el.right,
    );
    if (!word) {
      problems.push(`${d.key} at ${JSON.stringify(el)} is under no "${d.original}"`);
      continue;
    }
    const off = Math.max(Math.abs(word.left - el.left), Math.abs(word.right - el.right));
    if (off > TOLERANCE) problems.push(`${d.key} is ${off.toFixed(1)} px off`);
  }
  return problems;
}

async function setZoom(sw: Worker, page: Page, factor: number): Promise<void> {
  await sw.evaluate(
    async ([url, zoom]) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
      if (tab?.id !== undefined) await chrome.tabs.setZoom(tab.id, zoom);
    },
    [page.url(), factor] as const,
  );
}

const inside = (box: Box, area: Box) =>
  box.left >= area.left - 1 &&
  box.right <= area.right + 1 &&
  box.top >= area.top - 1 &&
  box.bottom <= area.bottom + 1;

test('OVL-01, OVL-02, OVL-08: underlines follow page and inner scrolling; only visible lines are drawn', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#nested', 12);
  await expect.poll(() => layoutProblems(t, 'nested')).toEqual([]);
  const innerBox = async () =>
    t.page.locator('#inner').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
  const visibleOnly = async () => {
    const area = await innerBox();
    const drawn = await t.drawn('nested');
    return drawn.length > 0 && drawn.length < 12 && drawn.every((d) => inside(d.box, area));
  };
  await expect.poll(visibleOnly).toBe(true);

  for (const scroll of [
    () => t.page.locator('#inner').evaluate((el) => el.scrollBy(0, 90)),
    () => t.page.locator('#outer').evaluate((el) => el.scrollBy(0, 70)),
    () => t.page.evaluate(() => window.scrollBy(0, 60)),
  ]) {
    await scroll();
    await expect.poll(() => layoutProblems(t, 'nested')).toEqual([]);
    await expect.poll(visibleOnly).toBe(true);
  }
});

test('OVL-04: layout accuracy at zoom 50% to 200%, in a transformed parent and a plain editor', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#moved');
  await t.focus('#covered');
  for (const zoom of [0.5, 0.67, 1.5, 2, 1]) {
    await setZoom(t.sw, t.page, zoom);
    await t.page.locator('#moved').scrollIntoViewIfNeeded();
    await expect.poll(() => layoutProblems(t, 'moved')).toEqual([]);
    await t.page.locator('#covered').scrollIntoViewIfNeeded();
    await expect.poll(() => layoutProblems(t, 'covered')).toEqual([]);
  }
});

test('OVL-05: a compose window that animates: the underline follows once it stops', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#compose-body');
  await expect.poll(() => layoutProblems(t, 'compose-body')).toEqual([]);
  const before = (await t.drawn('compose-body'))[0]?.box.top ?? 0;
  await t.page.locator('#slide').click();
  await t.page.waitForFunction(() => {
    const el = document.getElementById('compose');
    return el !== null && getComputedStyle(el).transform.endsWith(', 90)');
  });
  await expect.poll(() => layoutProblems(t, 'compose-body')).toEqual([]);
  expect(((await t.drawn('compose-body'))[0]?.box.top ?? 0) - before).toBeCloseTo(90, 0);
});

test('OVL-07: a menu or a fixed header over the words hides their underlines', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#covered');
  await expect.poll(async () => (await t.drawn('covered')).length).toBe(1);
  await t.page.locator('#menu-button').click();
  await expect.poll(async () => (await t.drawn('covered')).length).toBe(0);
  await t.page.locator('#menu-button').click();
  await expect.poll(async () => (await t.drawn('covered')).length).toBe(1);
  // Scroll the words under the fixed header.
  await t.page.evaluate(() => {
    const word = document.querySelector('#covered p');
    if (word) window.scrollBy(0, word.getBoundingClientRect().top - 20);
  });
  await expect.poll(async () => (await t.drawn('covered')).length).toBe(0);
});

test('OVL-09: an issue that wraps gets one underline per line', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const wrap: Issue = {
    ...TEH,
    original: 'teh quick brown foxes jump',
    replacements: ['the quick brown foxes jump'],
  };
  const t = await torture({ context, extensionId, serviceWorker, setScenario }, [wrap]);
  await t.focus('#narrow');
  await expect.poll(async () => (await t.drawn('narrow')).length).toBeGreaterThanOrEqual(2);
  const lines = (await t.drawn('narrow')).map((d) => Math.round(d.box.bottom));
  expect(new Set(lines).size).toBe(lines.length);
});

test('OVL-13: clicking an underlined word puts the caret there', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#covered');
  await t.page.locator('#moved').click();
  await t.page.locator('#covered').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect.poll(() => layoutProblems(t, 'covered')).toEqual([]);
  const box = (await t.drawn('covered'))[0]?.box as Box;
  await t.page.mouse.click((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  const caret = await t.page.evaluate(() => {
    const selection = document.getSelection();
    return {
      inField: document.activeElement?.id,
      text: selection?.anchorNode?.textContent ?? '',
      offset: selection?.anchorOffset ?? -1,
    };
  });
  expect(caret.inField).toBe('covered');
  const at = caret.text.indexOf('teh');
  expect(caret.offset).toBeGreaterThanOrEqual(at);
  expect(caret.offset).toBeLessThanOrEqual(at + 3);
});

test('OVL-17: a long document: only the visible underlines are drawn', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(60_000);
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  const index = await t.focus('#long', 8);
  // TIM-06: the paragraphs you can see were sent first.
  const area = await t.page.locator('#long').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  await expect.poll(async () => (await t.drawn('long')).length).toBeGreaterThan(3);
  await expect
    .poll(async () => (await topHook<LiveInfo>(t.sw, t.page, 'live', index)).issues.length, {
      timeout: 30_000,
    })
    .toBe(120);
  const drawn = await t.drawn('long');
  expect(drawn.length).toBeLessThan(20);
  expect(drawn.every((d) => inside(d.box, area))).toBe(true);
  await t.page.locator('#long').evaluate((el) => el.scrollBy(0, 2_000));
  await expect.poll(() => layoutProblems(t, 'long', 3)).toEqual([]);
});

test('OVL-20: in fullscreen the overlay moves into the fullscreen element', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#stage-editor');
  await expect.poll(() => layoutProblems(t, 'stage-editor')).toEqual([]);
  await t.page.locator('#fullscreen').click();
  await expect
    .poll(() => t.page.evaluate(() => document.querySelector('nib-root')?.parentElement?.id))
    .toBe('stage');
  await expect.poll(() => layoutProblems(t, 'stage-editor')).toEqual([]);
  await t.page.evaluate(() => document.exitFullscreen());
  await expect
    .poll(() => t.page.evaluate(() => document.querySelector('nib-root')?.parentElement?.tagName))
    .toBe('HTML');
});

test('OVL-21: printing hides the underlines', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#moved');
  await expect.poll(async () => (await t.drawn('moved')).length).toBe(1);
  const display = () =>
    t.page.evaluate(() => {
      const container = document
        .querySelector('nib-root')
        ?.shadowRoot?.querySelector('.nib-underlines');
      return container ? getComputedStyle(container).display : 'missing';
    });
  expect(await display()).not.toBe('none');
  await t.page.emulateMedia({ media: 'print' });
  expect(await display()).toBe('none');
});

test('OVL-03, OVL-06: a resized window, a growing field and late font metrics: underlines follow', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#moved');
  await expect.poll(() => layoutProblems(t, 'moved')).toEqual([]);
  await t.page.setViewportSize({ width: 520, height: 700 });
  await expect.poll(() => layoutProblems(t, 'moved')).toEqual([]);
  // Lines added above the word: it moves down (TIM-03 keeps the issue).
  await t.page.locator('#moved p').evaluate((p) => {
    const sel = document.getSelection();
    sel?.collapse(p.firstChild, 0);
  });
  await t.page.keyboard.press('Enter');
  await t.page.keyboard.press('Enter');
  // The caret may have scrolled the word under the fixed header (OVL-07): bring it back.
  await t.page.locator('#moved').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect.poll(() => layoutProblems(t, 'moved')).toEqual([]);
  // A web font arrives: metrics change with no DOM change at all (OVL-06).
  await t.page.evaluate(() => {
    const sheet = document.styleSheets[0];
    sheet?.insertRule('#moved { font-size: 24px; letter-spacing: 2px; }', sheet.cssRules.length);
    document.fonts.dispatchEvent(new Event('loadingdone'));
  });
  await expect.poll(() => layoutProblems(t, 'moved')).toEqual([]);
});

/** Each underline's colour, kind and shade, and the background of its field, as Chrome computes them. */
async function underlineColours(page: Page, field: string) {
  return page.evaluate((id) => {
    const root = document.querySelector('nib-root')?.shadowRoot;
    const nodes = [...(root?.querySelectorAll<HTMLElement>('.nib-ul') ?? [])];
    let background = 'rgba(0, 0, 0, 0)';
    for (let el: Element | null = document.getElementById(id); el; el = el.parentElement) {
      const color = getComputedStyle(el).backgroundColor;
      if (color !== 'rgba(0, 0, 0, 0)') {
        background = color;
        break;
      }
    }
    if (background === 'rgba(0, 0, 0, 0)') background = 'rgb(255, 255, 255)';
    return nodes.map((n) => ({
      id: n.dataset.id ?? '',
      kind: n.dataset.kind,
      tone: n.dataset.tone,
      color: getComputedStyle(n).backgroundColor,
      animation: getComputedStyle(n).animationName,
      background,
    }));
  }, field);
}

function luminance(css: string): number {
  const [r, g, b] = (css.match(/\d+(\.\d+)?/g) ?? []).map(Number).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastOf(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

test('task 3.7, OVL-10: red for correctness, blue for clarity, violet for tone, with 3:1 contrast on light and dark fields', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const clarity: Issue = {
    ...TEH,
    original: 'opens',
    replacements: ['is open'],
    category: 'clarity',
  };
  const tone: Issue = { ...TEH, original: 'covers', replacements: ['hides'], category: 'tone' };
  const dark: Issue = {
    ...TEH,
    original: 'Light text',
    replacements: ['Pale text'],
    category: 'word_choice',
  };
  const t = await torture({ context, extensionId, serviceWorker, setScenario }, [
    TEH,
    clarity,
    tone,
    dark,
  ]);
  await t.focus('#covered', 3);
  await expect.poll(async () => (await t.drawn('covered')).length).toBe(3);
  const light = await underlineColours(t.page, 'covered');
  expect(light.map((u) => [u.kind, u.tone, u.color]).sort()).toEqual([
    ['clarity', 'light', 'rgb(26, 115, 232)'],
    ['correctness', 'light', 'rgb(217, 48, 37)'],
    ['tone', 'light', 'rgb(142, 36, 170)'],
  ]);
  for (const u of light) expect(contrastOf(u.color, u.background)).toBeGreaterThanOrEqual(3);

  await t.focus('#dark', 2);
  await t.page.locator('#dark').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect.poll(async () => (await t.drawn('dark')).length).toBe(2);
  const keys = new Set((await t.drawn('dark')).map((d) => d.key));
  const onDark = (await underlineColours(t.page, 'dark')).filter((u) => keys.has(u.id));
  expect(onDark.map((u) => [u.kind, u.tone]).sort()).toEqual([
    ['clarity', 'dark'],
    ['correctness', 'dark'],
  ]);
  for (const u of onDark) {
    expect(u.background).toBe('rgb(18, 18, 18)');
    expect(contrastOf(u.color, u.background)).toBeGreaterThanOrEqual(3);
  }
});

test("OVL-18: with reduced motion the underlines don't animate", async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const t = await torture({ context, extensionId, serviceWorker, setScenario });
  await t.focus('#moved');
  await expect.poll(async () => (await t.drawn('moved')).length).toBe(1);
  expect((await underlineColours(t.page, 'moved'))[0]?.animation).toBe('nib-ul-in');
  await t.page.emulateMedia({ reducedMotion: 'reduce' });
  expect((await underlineColours(t.page, 'moved'))[0]?.animation).toBe('none');
});
