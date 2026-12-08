/**
 * Where text sits inside a `<textarea>` or `<input>` (docs/PLAN.md task 2.3).
 * Browsers give no Range for text inside a text control, so Nib lays out a
 * hidden copy (a mirror) with the same font, size, padding and wrapping, in
 * Nib's own Shadow DOM layer (never in the page's DOM, PLAN 3.10 rule 10),
 * and measures the copy. The mirror sits exactly over the field's content
 * box and scrolls with it, so its rects are the field's rects.
 *
 * Reads layout: call it in a `requestAnimationFrame` read phase, never in an
 * input handler (CLAUDE.md performance rule).
 */

export type TextControl = HTMLTextAreaElement | HTMLInputElement;

export interface Mirror {
  /** Client rects of the value's characters [start, end), one per line box. */
  measure(el: TextControl, start: number, end: number): DOMRect[];
  /** Several spans with one layout: the copy is laid out once, then only read. */
  measureAll(el: TextControl, spans: readonly { start: number; end: number }[]): DOMRect[][];
  destroy(): void;
}

/** Text layout properties copied from the field. */
const COPIED = [
  'direction',
  'font-family',
  'font-size',
  'font-size-adjust',
  'font-stretch',
  'font-style',
  'font-variant',
  'font-weight',
  'font-feature-settings',
  'font-kerning',
  'font-variation-settings',
  'letter-spacing',
  'word-spacing',
  'text-indent',
  'text-align',
  'text-transform',
  'text-rendering',
  'tab-size',
  'line-height',
  'word-break',
  'overflow-wrap',
  'hyphens',
  'writing-mode',
  'unicode-bidi',
] as const;

function px(value: string): number {
  return Number.parseFloat(value) || 0;
}

export function createMirror(container: HTMLElement): Mirror {
  const doc = container.ownerDocument;
  const box = doc.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.dataset.nibMirror = '';
  const text = doc.createTextNode('');
  box.append(text);
  container.append(box);

  function layOut(el: TextControl): void {
    const view = el.ownerDocument.defaultView ?? window;
    const style = view.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const textarea = el instanceof HTMLTextAreaElement;
    const s = box.style;
    s.cssText = '';
    for (const name of COPIED) s.setProperty(name, style.getPropertyValue(name));
    // The content box: inside the borders, without the scrollbar.
    const borderLeft = px(style.borderLeftWidth);
    const borderTop = px(style.borderTopWidth);
    const padTop = px(style.paddingTop);
    const padBottom = px(style.paddingBottom);
    const padLeft = px(style.paddingLeft);
    const padRight = px(style.paddingRight);
    const innerHeight = Math.max(0, el.clientHeight - padTop - padBottom);
    s.setProperty('position', 'absolute');
    s.setProperty('visibility', 'hidden');
    s.setProperty('pointer-events', 'none');
    s.setProperty('box-sizing', 'content-box');
    s.setProperty('margin', '0');
    s.setProperty('border', '0');
    s.setProperty('overflow', 'hidden');
    s.setProperty('left', `${rect.left + borderLeft}px`);
    s.setProperty('top', `${rect.top + borderTop}px`);
    s.setProperty('width', `${Math.max(0, el.clientWidth - padLeft - padRight)}px`);
    s.setProperty('height', `${innerHeight}px`);
    s.setProperty('padding', `${padTop}px ${padRight}px ${padBottom}px ${padLeft}px`);
    if (textarea) {
      s.setProperty('white-space', 'pre-wrap');
    } else {
      // One line, vertically centred as Chrome centres an input's text.
      s.setProperty('white-space', 'pre');
      s.setProperty('line-height', `${innerHeight}px`);
    }
    // A trailing newline needs something after it to take up its line.
    text.data = el.value.endsWith('\n') ? `${el.value} ` : el.value;
    box.scrollTop = el.scrollTop;
    box.scrollLeft = el.scrollLeft;
  }

  function rects(range: Range, length: number, start: number, end: number): DOMRect[] {
    const from = Math.min(Math.max(0, start), length);
    const to = Math.min(Math.max(from, end), length);
    range.setStart(text, from);
    range.setEnd(text, to);
    return Array.from(range.getClientRects());
  }

  return {
    measure(el, start, end) {
      layOut(el);
      return rects(doc.createRange(), el.value.length, start, end);
    },
    measureAll(el, spans) {
      if (!spans.length) return [];
      layOut(el);
      const range = doc.createRange();
      return spans.map((span) => rects(range, el.value.length, span.start, span.end));
    },
    destroy() {
      box.remove();
    },
  };
}
