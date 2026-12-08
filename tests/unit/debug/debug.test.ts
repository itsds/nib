// @vitest-environment happy-dom
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEBUG_MARKERS } from '../../../scripts/debug-markers.mjs';
import { ContentEditableAdapter } from '../../../src/content/adapters/contenteditable';
import { TextareaAdapter } from '../../../src/content/adapters/textarea';
import {
  DEBUG_OVERLAY_KEY,
  onDebugOverlayChange,
  readDebugOverlay,
  writeDebugOverlay,
} from '../../../src/debug/flag';
import { createDebugOverlay } from '../../../src/debug/overlay';
import { MAX_DRAWN, describe as describeField, placePanel, shown } from '../../../src/debug/view';
import { editable, textarea } from '../../helpers/fake-editing';

/**
 * The developer debug overlay (docs/PLAN.md task 2.12). happy-dom has no
 * layout, so the boxes are checked in tests/e2e/debug.spec.ts.
 */

const options = { mirrorHost: () => document.body };
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

describe('the switch', () => {
  it('is off until turned on, and reports changes', async () => {
    expect(await readDebugOverlay()).toBe(false);
    const seen: boolean[] = [];
    const stop = onDebugOverlayChange((on) => seen.push(on));
    await writeDebugOverlay(true);
    expect(await readDebugOverlay()).toBe(true);
    await writeDebugOverlay(false);
    stop();
    await writeDebugOverlay(true);
    expect(seen).toEqual([true, false]);
  });
});

describe('the view', () => {
  it('shows opaque islands and line breaks inside a paragraph', () => {
    expect(shown('ping \ufffc now\nnext')).toBe('ping [object] now↵\nnext');
  });

  it('puts the panel right of the field, else left, else below, always on screen', () => {
    const viewport = { width: 1200, height: 800 };
    expect(placePanel({ left: 100, top: 50, width: 400, height: 100 }, viewport)).toMatchObject({
      left: 508,
      top: 50,
    });
    expect(placePanel({ left: 700, top: 50, width: 450, height: 100 }, viewport)).toMatchObject({
      left: 352,
    });
    const below = placePanel({ left: 20, top: 50, width: 1160, height: 100 }, viewport);
    expect(below).toMatchObject({ left: 20, top: 158 });
    const narrow = placePanel(
      { left: 0, top: 790, width: 300, height: 10 },
      { width: 200, height: 400 },
    );
    expect(narrow.width).toBe(184);
    expect(narrow.top).toBeLessThanOrEqual(400 - 8 - 120);
  });

  it('describes the field: quirk, kind, version, sizes, live check and each paragraph', () => {
    const host = editable(
      '<p>One \u00a0two.</p><p>ping <span contenteditable="false">@sam</span></p>',
    );
    const adapter = new ContentEditableAdapter(host, {
      ...options,
      quirk: { name: 'demo', matches: () => true },
    });
    const view = describeField(adapter, { width: 1000, height: 700 });
    expect(view.title).toMatch(/^demo · contenteditable · v\d+$/);
    expect(view.facts[1]).toBe('2 paragraphs');
    expect(view.facts[2]).toBe('Live check: on');
    expect(view.paragraphs.map((p) => p.text)).toEqual(['One  two.', 'ping [object]']);

    const search = new TextareaAdapter(textarea('x'), { ...options, liveCheck: false });
    const plain = describeField(search, { width: 1000, height: 700 });
    expect(plain.title).toMatch(/^no quirk · textarea/);
    expect(plain.facts).toEqual([
      '1 model characters (1 on the page)',
      '1 paragraph',
      'Live check: off (search)',
    ]);
  });

  it(`draws at most ${MAX_DRAWN} paragraphs but lists them all`, () => {
    const lines = Array.from({ length: MAX_DRAWN + 2 }, (_, i) => `Line ${i}.`).join('\n\n');
    const adapter = new TextareaAdapter(textarea(lines), options);
    const rects = vi.spyOn(adapter, 'rangeRects');
    const view = describeField(adapter, { width: 1000, height: 700 });
    expect(view.paragraphs).toHaveLength(MAX_DRAWN + 2);
    expect(rects).toHaveBeenCalledTimes(MAX_DRAWN);
    expect(view.facts[1]).toBe(`${MAX_DRAWN + 2} paragraphs, first ${MAX_DRAWN} drawn`);
  });
});

describe('the overlay', () => {
  it('follows a field while on, redraws when it changes, and leaves when off', async () => {
    const holder = document.createElement('div');
    document.body.append(holder);
    const root = holder.attachShadow({ mode: 'open' });
    const overlay = createDebugOverlay({ root: () => root });
    const area = textarea('First.\n\nSecond.');
    const adapter = new TextareaAdapter(area, options);

    overlay.follow(adapter);
    await frame();
    // Off: nothing drawn.
    expect(root.querySelector('[data-testid="nib-debug-overlay"]')).toBeNull();

    overlay.setEnabled(true);
    await frame();
    const texts = () =>
      Array.from(root.querySelectorAll('[data-testid="nib-debug-text"]'), (n) => n.textContent);
    expect(texts()).toEqual(['First.', 'Second.']);

    area.value = 'First.\n\nSecond.\n\nThird.';
    area.dispatchEvent(new Event('input'));
    await frame();
    await frame();
    expect(texts()).toEqual(['First.', 'Second.', 'Third.']);

    // The field left: the overlay goes too.
    overlay.follow(null);
    await frame();
    expect(root.querySelector('[data-testid="nib-debug-overlay"]')).toBeNull();

    overlay.follow(adapter);
    await frame();
    expect(texts()).toHaveLength(3);
    overlay.setEnabled(false);
    expect(root.childElementCount).toBe(0);

    overlay.setEnabled(true);
    overlay.destroy();
    await frame();
    expect(root.childElementCount).toBe(0);
  });

  it('a destroyed adapter is not drawn', async () => {
    const holder = document.createElement('div');
    document.body.append(holder);
    const root = holder.attachShadow({ mode: 'open' });
    const overlay = createDebugOverlay({ root: () => root });
    const adapter = new TextareaAdapter(textarea('x'), options);
    adapter.destroy();
    overlay.setEnabled(true);
    overlay.follow(adapter);
    await frame();
    expect(root.childElementCount).toBe(0);
  });
});

describe('production builds leave it out', () => {
  const src = path.resolve(import.meta.dirname, '../../../src');

  async function* sources(dir: string): AsyncGenerator<string> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* sources(full);
      else if (/\.tsx?$/.test(entry.name)) yield full;
    }
  }

  it("verify:build's markers are the overlay's own strings", async () => {
    const debug = await Promise.all(
      ['flag.ts', 'DebugOverlay.tsx', 'DebugToggle.tsx'].map((f) =>
        readFile(path.join(src, 'debug', f), 'utf8'),
      ),
    );
    const all = debug.join('\n');
    expect(DEBUG_OVERLAY_KEY.startsWith('nib.debug.')).toBe(true);
    for (const marker of DEBUG_MARKERS) expect(all, marker).toContain(marker);
  });

  it('only src/debug holds them, and every use of src/debug is behind the production check', async () => {
    for await (const file of sources(src)) {
      const rel = path.relative(src, file);
      if (rel.startsWith('debug')) continue;
      const code = await readFile(file, 'utf8');
      for (const marker of DEBUG_MARKERS)
        expect(code.includes(marker), `${rel}: ${marker}`).toBe(false);
      if (!code.includes("from '../debug/") && !code.includes("from '../../debug/")) continue;
      // Each file that imports the overlay uses it only behind the build-mode check.
      expect(code, rel).toContain("import.meta.env.MODE !== 'production'");
    }
  });
});
