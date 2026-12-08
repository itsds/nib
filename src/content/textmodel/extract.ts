/**
 * DOM → text with an exact offset map (docs/PLAN.md task 2.1).
 *
 * `extract(host)` walks an editor's DOM in document order and returns the
 * text you see in it, plus the pieces that say where every character came
 * from. Nothing is lost: any offset in the text maps back to a DOM boundary
 * point, and any DOM point maps to an offset (textmodel/ranges.ts).
 *
 * - Block elements and `<br>` become `\n` (TXT-01). Lists and table cells are
 *   blocks, so each item or cell is its own line (TXT-18).
 * - `contenteditable=false` islands (mentions, chips) and images, emoji
 *   images included, become one U+FFFC object character (FLD-16, TXT-20).
 * - Hidden text (display none, `hidden`, `aria-hidden` ghost text,
 *   placeholders) is skipped (TXT-12). Quoted replies and signatures are left
 *   out (TXT-13).
 * - Collapsible whitespace is collapsed as CSS does, so the indentation of
 *   the page's HTML never reaches the model.
 *
 * It reads computed style (never layout), so call it outside input and
 * keydown handlers (CLAUDE.md performance rule). It changes nothing.
 */

import { EXCLUDED_SELECTOR } from '../scope';

/** Stands for one opaque thing in the text: a mention chip, an image, an attachment. */
export const OBJECT_CHAR = '￼';

/** A DOM boundary point: where a Range can start or end. */
export interface Point {
  node: Node;
  offset: number;
}

export type Piece =
  /** Characters copied one to one from `node.data`, starting at `from`. */
  | { kind: 'text'; start: number; end: number; node: Text; from: number }
  /** One space standing for a run of collapsed whitespace, `node.data[from, to)`. */
  | { kind: 'space'; start: number; end: number; node: Text; from: number; to: number }
  /**
   * A `\n`: a block boundary (`block: true`) or a `<br>` line break. `before`
   * and `after` are the DOM points on either side of it.
   */
  | { kind: 'break'; start: number; end: number; block: boolean; before: Point; after: Point }
  /** U+FFFC for an opaque element. */
  | { kind: 'object'; start: number; end: number; el: Element };

export interface Extraction {
  host: HTMLElement;
  /** The text as you see it. */
  text: string;
  /** Where each character came from, in order, without gaps. */
  pieces: readonly Piece[];
  /** Offsets of the `\n`s that end a block (a paragraph). The other `\n`s are line breaks inside one (TXT-19). */
  blockBreaks: readonly number[];
}

/** Computed style reads, injectable so the rules can be unit tested. */
export interface StyleProbe {
  display(el: Element): string;
  /** 'collapse' | 'preserve' | 'preserve-breaks' | 'break-spaces' | 'preserve-spaces' */
  whiteSpace(el: Element): string;
  visibility(el: Element): string;
}

export interface ExtractOptions {
  /** Subtrees left out of the text: quoted replies and signatures (TXT-13). */
  exclude?: string;
  /** Subtrees that are never shown as text: ghost text, placeholders (TXT-12). */
  hidden?: string;
  /** Elements read as one object character, beyond contenteditable=false islands and images. */
  opaque?: string;
  style?: StyleProbe;
}

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'CAPTION',
  'DD',
  'DETAILS',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

/** Never text, never shown. */
const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'NIB-ROOT']);

/** Replaced and embedded elements: one object character each. */
const OBJECT_TAGS = new Set([
  'IMG',
  'PICTURE',
  'SVG',
  'CANVAS',
  'VIDEO',
  'AUDIO',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'INPUT',
  'BUTTON',
  'SELECT',
  'TEXTAREA',
  'METER',
  'PROGRESS',
]);

/** Collapsible whitespace (not nbsp, which CSS never collapses). */
const COLLAPSIBLE = /[ \t\n\r\f]/;

function tagOf(el: Element): string {
  return el.tagName.toUpperCase();
}

function fromWhiteSpace(value: string): string {
  switch (value) {
    case 'pre':
    case 'pre-wrap':
      return 'preserve';
    case 'pre-line':
      return 'preserve-breaks';
    case 'break-spaces':
      return 'break-spaces';
    default:
      return 'collapse';
  }
}

/** Reads `getComputedStyle`, with tag defaults where a value is missing. */
export const domStyle: StyleProbe = {
  display(el) {
    const value = el.ownerDocument.defaultView?.getComputedStyle(el).display ?? '';
    return value || (BLOCK_TAGS.has(tagOf(el)) ? 'block' : 'inline');
  },
  whiteSpace(el) {
    const style = el.ownerDocument.defaultView?.getComputedStyle(el);
    const collapse = style?.getPropertyValue('white-space-collapse') ?? '';
    return collapse || fromWhiteSpace(style?.whiteSpace ?? '');
  },
  visibility(el) {
    return el.ownerDocument.defaultView?.getComputedStyle(el).visibility || 'visible';
  },
};

function isBlockDisplay(display: string): boolean {
  return !display.startsWith('inline') && display !== 'contents' && display !== 'none';
}

function indexIn(node: Node): number {
  let index = 0;
  for (let n = node.previousSibling; n; n = n.previousSibling) index += 1;
  return index;
}

function before(node: Node): Point {
  return { node: node.parentNode ?? node, offset: node.parentNode ? indexIn(node) : 0 };
}

function after(node: Node): Point {
  return { node: node.parentNode ?? node, offset: node.parentNode ? indexIn(node) + 1 : 0 };
}

class Builder {
  text = '';
  readonly pieces: Piece[] = [];
  readonly blockBreaks: number[] = [];
  /** A collapsed space not written yet: it only counts if more text follows on the line. */
  pending: { node: Text; from: number; to: number } | null = null;

  private push(piece: Piece, value: string): void {
    this.pieces.push(piece);
    this.text += value;
  }

  private flushSpace(): void {
    const space = this.pending;
    if (!space) return;
    this.pending = null;
    const start = this.text.length;
    this.push({ kind: 'space', start, end: start + 1, ...space }, ' ');
  }

  chars(node: Text, from: number, to: number): void {
    if (to <= from) return;
    this.flushSpace();
    const start = this.text.length;
    const last = this.pieces.at(-1);
    // Extend the previous piece when it is the same node, right before this run.
    if (
      last?.kind === 'text' &&
      last.node === node &&
      last.from + (last.end - last.start) === from
    ) {
      last.end += to - from;
      this.text += node.data.slice(from, to);
      return;
    }
    this.push(
      { kind: 'text', start, end: start + to - from, node, from },
      node.data.slice(from, to),
    );
  }

  space(node: Text, from: number, to: number): void {
    // Whitespace at the start of a line, or right after another collapsed space, is not shown.
    if (this.pending || !this.text || this.text.endsWith('\n')) return;
    this.pending = { node, from, to };
  }

  object(el: Element): void {
    this.flushSpace();
    const start = this.text.length;
    this.push({ kind: 'object', start, end: start + 1, el }, OBJECT_CHAR);
  }

  /** A `<br>`, or a newline in text whose white-space is preserved. */
  lineBreak(beforePoint: Point, afterPoint: Point): void {
    // Whitespace before a line break is not shown.
    this.pending = null;
    const start = this.text.length;
    this.push(
      {
        kind: 'break',
        start,
        end: start + 1,
        block: false,
        before: beforePoint,
        after: afterPoint,
      },
      '\n',
    );
  }

  /** A block boundary: at most one `\n`, never at the very start. */
  blockBreak(beforePoint: Point, afterPoint: Point): void {
    this.pending = null;
    if (!this.text) return;
    if (this.text.endsWith('\n')) {
      // A <br> that ends a block shows no extra line; the block boundary takes it over.
      const last = this.pieces.at(-1);
      if (last?.kind === 'break' && !last.block) {
        last.block = true;
        this.blockBreaks.push(last.start);
      }
      return;
    }
    const start = this.text.length;
    this.blockBreaks.push(start);
    this.push(
      { kind: 'break', start, end: start + 1, block: true, before: beforePoint, after: afterPoint },
      '\n',
    );
  }

  finish(): void {
    this.pending = null;
    // A trailing line break shows nothing (a <br> that holds an empty last line open).
    while (this.text.endsWith('\n')) {
      const last = this.pieces.pop();
      if (last?.kind === 'break' && last.block) this.blockBreaks.pop();
      this.text = this.text.slice(0, -1);
    }
  }
}

interface Walk {
  out: Builder;
  style: StyleProbe;
  exclude: string;
  hidden: string;
  opaque: string;
  host: HTMLElement;
  modes: Map<Element, string | null>;
}

function matches(el: Element, selector: string): boolean {
  if (!selector) return false;
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function isHiddenElement(el: Element, walk: Walk): boolean {
  if (SKIPPED_TAGS.has(tagOf(el))) return true;
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
  return matches(el, walk.hidden);
}

function isOpaque(el: Element, walk: Walk): boolean {
  if (OBJECT_TAGS.has(tagOf(el))) return true;
  if (el !== walk.host && el.getAttribute('contenteditable') === 'false') return true;
  return matches(el, walk.opaque);
}

/** How a text node's parent shows text: null when it's invisible. Cached per parent. */
function textMode(node: Text, walk: Walk): string | null {
  const parent = node.parentElement;
  if (!parent) return 'collapse';
  const cached = walk.modes.get(parent);
  if (cached !== undefined) return cached;
  const mode = walk.style.visibility(parent) === 'visible' ? walk.style.whiteSpace(parent) : null;
  walk.modes.set(parent, mode);
  return mode;
}

function readText(node: Text, walk: Walk): void {
  const mode = textMode(node, walk);
  if (mode === null) return;
  const data = node.data;
  const keepSpaces = mode === 'preserve' || mode === 'break-spaces' || mode === 'preserve-spaces';
  const keepBreaks = mode !== 'collapse' && mode !== 'preserve-spaces';
  let i = 0;
  while (i < data.length) {
    const ch = data.charAt(i);
    if ((ch === '\n' || ch === '\r') && keepBreaks) {
      // "\r\n" is one line break.
      const end = ch === '\r' && data.charAt(i + 1) === '\n' ? i + 2 : i + 1;
      walk.out.lineBreak({ node, offset: i }, { node, offset: end });
      i = end;
      continue;
    }
    if (COLLAPSIBLE.test(ch) && !keepSpaces) {
      let end = i + 1;
      while (end < data.length && COLLAPSIBLE.test(data.charAt(end))) {
        if (keepBreaks && (data.charAt(end) === '\n' || data.charAt(end) === '\r')) break;
        end += 1;
      }
      walk.out.space(node, i, end);
      i = end;
      continue;
    }
    // A run of characters kept as they are.
    let end = i + 1;
    while (end < data.length) {
      const next = data.charAt(end);
      if ((next === '\n' || next === '\r') && keepBreaks) break;
      if (COLLAPSIBLE.test(next) && !keepSpaces) break;
      end += 1;
    }
    walk.out.chars(node, i, end);
    i = end;
  }
}

function readChildren(parent: Node, walk: Walk): void {
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE) {
      readText(child as Text, walk);
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      readElement(child as Element, walk);
    }
  }
}

function readElement(el: Element, walk: Walk): void {
  if (isHiddenElement(el, walk)) return;
  const tag = tagOf(el);
  if (tag === 'BR') {
    walk.out.lineBreak(before(el), after(el));
    return;
  }
  const display = walk.style.display(el);
  if (display === 'none') return;
  const block = isBlockDisplay(display);
  if (matches(el, walk.exclude)) {
    // Left out, but it still separates what comes before from what comes after.
    if (block) walk.out.blockBreak(before(el), after(el));
    return;
  }
  if (block) walk.out.blockBreak(before(el), { node: el, offset: 0 });
  if (isOpaque(el, walk)) {
    walk.out.object(el);
  } else if (tag !== 'HR') {
    readChildren(el, walk);
  }
  if (block) walk.out.blockBreak({ node: el, offset: el.childNodes.length }, after(el));
}

/** The text of an editing host, with its offset map. */
export function extract(host: HTMLElement, options: ExtractOptions = {}): Extraction {
  const out = new Builder();
  const walk: Walk = {
    out,
    style: options.style ?? domStyle,
    exclude: [EXCLUDED_SELECTOR, options.exclude].filter(Boolean).join(','),
    hidden: options.hidden ?? '',
    opaque: options.opaque ?? '',
    host,
    modes: new Map(),
  };
  readChildren(host, walk);
  out.finish();
  return { host, text: out.text, pieces: out.pieces, blockBreaks: out.blockBreaks };
}
