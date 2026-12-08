import { normalizeText } from '../../src/core/normalize';
import { createLayer } from '../../src/content/layer';
import { extract } from '../../src/content/textmodel/extract';
import { createMirror } from '../../src/content/textmodel/mirror';
import { rangeFor } from '../../src/content/textmodel/ranges';

/**
 * Nib's text model, run in the page for layout tests (tests/e2e/textmodel.spec.ts).
 * The extension isn't involved: this checks the code against Chrome's own layout.
 */
type Rect = { left: number; top: number; right: number; bottom: number };

const plain = (rect: DOMRect): Rect => ({
  left: rect.left,
  top: rect.top,
  right: rect.right,
  bottom: rect.bottom,
});

const layer = createLayer({ css: '', mode: 'open' });
const mirror = createMirror(layer.mount);

function host(selector: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
}

const lab = {
  /** The extracted DOM text and the model text of an editable element. */
  text(selector: string) {
    const ex = extract(host(selector));
    return { dom: ex.text, model: normalizeText(ex.text).text };
  },
  /** Rects and text of the model span `[start, end)` in an editable element, found by `needle`. */
  span(selector: string, needle: string) {
    const ex = extract(host(selector));
    const { text, map } = normalizeText(ex.text);
    const start = text.indexOf(needle);
    if (start < 0) throw new Error(`no "${needle}"`);
    const range = rangeFor(ex, map, start, start + needle.length);
    return { text: range.toString(), rects: Array.from(range.getClientRects(), plain) };
  },
  /** Mirror rects of `needle` in a text control's value. */
  mirror(selector: string, needle: string) {
    const el = host(selector) as HTMLTextAreaElement | HTMLInputElement;
    const start = el.value.indexOf(needle);
    if (start < 0) throw new Error(`no "${needle}"`);
    return { start, rects: mirror.measure(el, start, start + needle.length).map(plain) };
  },
};

Object.assign(window, { nibLab: lab });
