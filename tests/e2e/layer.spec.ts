import type { Locator, Page, Worker } from '@playwright/test';
import type { UnderlineInfo } from '../../src/content/test-hook';
import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { ENABLED, openSite, serveFixtures, topHook } from './sites';

/**
 * Nib's layer against the page around it, on the chat fixture: site CSS
 * can't reach Nib's UI or its host and Nib's CSS can't reach the site
 * (OVL-11, OVL-22), Nib's
 * cards sit above the site's own layers while underlines stay inside the
 * field (OVL-12), copied text has no underlines in it (USR-09), and the
 * editor keeps its own semantics while the card and Badge are labelled
 * (USR-10).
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
const SENTENCE = 'Remember to buy teh milk on the way home';

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

interface Chat {
  page: Page;
  sw: Worker;
  card: Locator;
  /** Type into a field and wait for its one underline. */
  write: (selector: string) => Promise<UnderlineInfo>;
  /** Move the mouse onto an underlined word and wait for its card. */
  hover: (info: UnderlineInfo) => Promise<void>;
  /** A field's one underline, once it stays put between two reads. */
  settled: (field: string) => Promise<UnderlineInfo>;
}

async function chat(setup: Parameters<typeof openSite>[0]): Promise<Chat> {
  const page = await openSite(setup, 'chat', []);
  await setup.setScenario({ check: { issues: [TEH] } });
  const sw = setup.serviceWorker;
  const card = page.getByTestId('nib-card');
  const drawn = async (field: string) =>
    (await topHook<{ drawn: UnderlineInfo[] }>(sw, page, 'underlines')).drawn.filter(
      (d) => d.field === field,
    );
  return {
    page,
    sw,
    card,
    async write(selector) {
      await page.locator(selector).click();
      await page.keyboard.type(SENTENCE);
      const field = selector.replace(/^#/, '');
      await expect.poll(async () => (await drawn(field)).length).toBe(1);
      const [info] = await drawn(field);
      if (!info) throw new Error('no underline');
      return info;
    },
    async hover({ box }) {
      await page.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2);
      await expect(card).toBeVisible();
    },
    async settled(field) {
      let last = '';
      let info: UnderlineInfo | undefined;
      await expect
        .poll(async () => {
          [info] = await drawn(field);
          const now = JSON.stringify(info?.box ?? null);
          const same = info !== undefined && now === last;
          last = now;
          return same;
        })
        .toBe(true);
      if (!info) throw new Error('no underline');
      return info;
    },
  };
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('not shown');
  return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
}

/** The computed styles that make Nib's card and Badge look like Nib's. */
async function nibLooks(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector('nib-root');
    const shadow = root?.shadowRoot;
    const pick = (el: Element | null | undefined) => {
      if (!el) return null;
      const s = getComputedStyle(el);
      return {
        font: s.fontFamily,
        size: s.fontSize,
        color: s.color,
        spacing: s.letterSpacing,
        padding: s.padding,
        border: s.borderTopWidth,
        display: s.display,
      };
    };
    const host = root ? getComputedStyle(root) : null;
    return {
      host: host && {
        position: host.position,
        width: host.width,
        height: host.height,
        pointer: host.pointerEvents,
        display: host.display,
      },
      card: pick(shadow?.querySelector('[data-testid="nib-card"]')),
      fix: pick(shadow?.querySelector('[data-testid="nib-card-fix"]')),
      badge: pick(shadow?.querySelector('[data-testid="nib-badge"]')),
    };
  });
}

test("OVL-11, OVL-22: the site's CSS, even !important, doesn't reach Nib's UI or its host; Nib adds no CSS to the site", async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario });
  const site = () =>
    c.page.evaluate(() => {
      const s = getComputedStyle(document.getElementById('composer') as Element);
      return {
        sheets: [...document.styleSheets].map((sheet) => sheet.href ?? 'inline'),
        adopted: document.adoptedStyleSheets.length,
        styles: document.querySelectorAll('style').length,
        composer: { font: s.fontFamily, color: s.color, padding: s.padding },
        height: document.documentElement.scrollHeight,
      };
    });
  const before = await site();
  const info = await c.write('#composer');
  await c.hover(info);

  // Nib injected nothing into the page's styles.
  const withNib = await site();
  expect(withNib).toEqual(before);
  expect(withNib.adopted).toBe(0);
  expect(withNib.styles).toBe(0);
  expect(withNib.sheets).toHaveLength(1);

  const clean = await nibLooks(c.page);
  expect(clean.host).toEqual({
    position: 'fixed',
    width: '0px',
    height: '0px',
    pointer: 'none',
    display: 'block',
  });
  expect(clean.card).not.toBeNull();

  // A hostile stylesheet: !important on every element and on every child of <html>.
  await c.page.mouse.move(5, 5);
  await expect(c.card).toHaveCount(0);
  await c.page.addStyleTag({
    content: `
      * { font-family: "Comic Sans MS", cursive !important; color: rgb(255, 0, 0) !important;
          letter-spacing: 6px !important; font-size: 30px !important; }
      html > * { position: static !important; display: block !important; width: 400px !important;
                 height: 400px !important; pointer-events: auto !important; z-index: 0 !important; }
      div, button, p, span { padding: 25px !important; border: 7px solid lime !important;
                             display: inline !important; }
      [role="dialog"], [data-testid] { display: none !important; }
    `,
  });
  // The site's fonts moved the words: hover where the underline is now.
  await c.hover(await c.settled('composer'));
  const hostile = await nibLooks(c.page);
  expect(hostile).toEqual(clean);
  // The host still takes no clicks: the page under it gets them.
  expect(await c.page.evaluate(() => document.elementFromPoint(50, 50)?.localName)).not.toBe(
    'nib-root',
  );
});

test('OVL-12: a site layer at the top z-index stays under the card; underlines stay inside the field', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario });
  const info = await c.write('#composer');
  await c.hover(info);
  const where = await boxOf(c.card);
  await c.page.mouse.move(5, 5);
  await expect(c.card).toHaveCount(0);

  // The site puts its own layer, at the highest z-index, where the card opens.
  await c.page.evaluate((box) => {
    const layer = document.createElement('div');
    layer.id = 'site-layer';
    layer.textContent = 'A site popup';
    Object.assign(layer.style, {
      position: 'fixed',
      zIndex: '2147483647',
      left: `${box.left - 20}px`,
      top: `${box.top}px`,
      width: `${box.right - box.left + 40}px`,
      height: `${box.bottom - box.top}px`,
      background: 'white',
    });
    document.body.append(layer);
  }, where);
  // The layer is beside the word, not over it, so the underline stays.
  await c.hover(info);
  const card = await boxOf(c.card);
  const top = await c.page.evaluate(
    ([x, y]) => document.elementFromPoint(x as number, y as number)?.localName,
    [(card.left + card.right) / 2, (card.top + card.bottom) / 2],
  );
  expect(top).toBe('nib-root');
  // And it takes clicks.
  await c.card.getByTestId('nib-card-dismiss').click();
  await expect(c.card).toHaveCount(0);

  // Underlines never float outside their field, even when the field scrolls.
  await c.page.locator('#composer').evaluate((el) => {
    const ta = el as HTMLTextAreaElement;
    ta.value = `${'Line of padding text\n'.repeat(6)}I saw teh cat today`;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.scrollTop = 0;
  });
  const field = await boxOf(c.page.locator('#composer'));
  await c.page.waitForTimeout(1_500);
  const drawn = (await topHook<{ drawn: UnderlineInfo[] }>(c.sw, c.page, 'underlines')).drawn;
  for (const d of drawn.filter((u) => u.field === 'composer')) {
    expect(d.box.top).toBeGreaterThanOrEqual(field.top - 1);
    expect(d.box.bottom).toBeLessThanOrEqual(field.bottom + 1);
  }
  await c.page.locator('#composer').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect
    .poll(
      async () =>
        (await topHook<{ drawn: UnderlineInfo[] }>(c.sw, c.page, 'underlines')).drawn.filter(
          (u) => u.field === 'composer',
        ).length,
    )
    .toBe(1);
});

test('USR-09: copying underlined text copies the text only', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ENABLED });
  const c = await chat({ context, extensionId, serviceWorker, setScenario });
  const copy = async () => {
    await c.page.keyboard.press('ControlOrMeta+C');
    return c.page.evaluate(() => navigator.clipboard.readText());
  };

  // From a rich editor and from a textarea.
  const rich = await c.write('#rich');
  await c.page.keyboard.press('ControlOrMeta+A');
  expect(await copy()).toBe(SENTENCE);
  await c.hover(rich);
  await c.page.mouse.move(5, 5);
  await c.write('#note');
  await c.page.keyboard.press('ControlOrMeta+A');
  expect(await copy()).toBe(SENTENCE);

  // The whole page, with a card open: none of Nib's text comes along.
  await c.page.locator('h1').click();
  await c.hover(rich);
  await c.page.keyboard.press('ControlOrMeta+A');
  const page = await copy();
  expect(page).toContain(SENTENCE);
  for (const nib of ['Looks like a typo.', 'Dismiss', 'Turn off', 'Spelling']) {
    expect(page).not.toContain(nib);
  }
});

test("USR-10: the editor's own roles and labels are unchanged; the card and the Badge are labelled", async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  const c = await chat({ context, extensionId, serviceWorker, setScenario });
  const semantics = () =>
    c.page.locator('#rich').evaluate((el) => ({
      attributes: [...el.attributes]
        .map((a) => `${a.name}=${a.value}`)
        .filter((a) => !a.startsWith('style='))
        .sort(),
      nibInside: el.querySelector('nib-root, [class^="nib"]') !== null,
    }));
  const before = await semantics();
  const info = await c.write('#rich');
  await c.hover(info);
  expect(await semantics()).toEqual(before);
  expect(before.nibInside).toBe(false);
  await expect(c.page.getByRole('textbox', { name: 'Assistant prompt' })).toHaveText(SENTENCE);

  // The card is a labelled dialog with named buttons; the underlines are hidden from screen readers.
  const dialog = c.page.getByRole('dialog', { name: 'Spelling suggestion' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Replace “teh” with “the”' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Dismiss' })).toBeVisible();
  expect(
    await c.page.evaluate(
      () =>
        document.querySelector('nib-root')?.shadowRoot?.querySelector('.nib-underlines')
          ?.ariaHidden,
    ),
  ).toBe('true');
  await expect(c.page.getByRole('button', { name: /^Nib: / })).toBeVisible();
});
