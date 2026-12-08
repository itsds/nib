/**
 * Simple DOM-to-text for Phase 1 (docs/PLAN.md task 1.3). Phase 2 replaces it
 * with the full text model and offset maps (textmodel/extract.ts). It works
 * on Ranges and cloned fragments, so it never reads layout.
 */

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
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
  'TABLE',
  'TR',
  'UL',
]);
/** Blocks with a blank line around them, as `innerText` does for paragraphs and headings. */
const SPACED_BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);

/** Formatting that a plain-text rewrite can't keep (RWR-11). */
const RICH_SELECTOR = [
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'a[href]',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'code',
  'table',
  'img',
  'font',
  '[style*="font-weight"]',
  '[style*="font-style"]',
  '[style*="text-decoration"]',
].join(',');

class TextBuilder {
  #out = '';

  text(value: string): void {
    this.#out += value;
  }

  /** At least `count` line breaks here, unless at the very start. */
  breaks(count: number): void {
    if (!this.#out) return;
    const trailing = /\n*$/.exec(this.#out)?.[0].length ?? 0;
    if (trailing < count) this.#out += '\n'.repeat(count - trailing);
  }

  toString(): string {
    return this.#out;
  }
}

function isSkipped(el: Element): boolean {
  return (
    SKIPPED_TAGS.has(el.tagName) ||
    el.hasAttribute('hidden') ||
    el.getAttribute('aria-hidden') === 'true'
  );
}

function walk(node: Node, out: TextBuilder): void {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE) {
      out.text((child as Text).data.replace(/\u00a0/g, ' '));
    } else if (child instanceof Element) {
      if (isSkipped(child)) continue;
      if (child.tagName === 'BR') {
        out.text('\n');
        continue;
      }
      const block = BLOCK_TAGS.has(child.tagName);
      const gap = SPACED_BLOCKS.has(child.tagName) ? 2 : 1;
      if (block) out.breaks(gap);
      walk(child, out);
      if (block) out.breaks(gap);
    }
  }
}

/** The text of a node's content: blocks and `<br>` become line breaks; hidden and aria-hidden parts are skipped. */
export function nodeText(node: Node): string {
  const out = new TextBuilder();
  walk(node, out);
  return out.toString().replace(/\n+$/, '');
}

/** The text nodes `nodeText` reads, in document order: hidden and aria-hidden parts are skipped. */
export function visibleTextNodes(root: Node): Text[] {
  const nodes: Text[] = [];
  const visit = (node: Node) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === Node.TEXT_NODE) nodes.push(child as Text);
      else if (child instanceof Element && !isSkipped(child)) visit(child);
    }
  };
  visit(root);
  return nodes;
}

export function rangeText(range: Range): string {
  return nodeText(range.cloneContents());
}

export function hasRichFormatting(range: Range): boolean {
  const fragment = range.cloneContents();
  return fragment.querySelector(RICH_SELECTOR) !== null;
}

/** Whitespace-insensitive form used to compare texts read back from editors (APL-10, RWR-04). */
export function normalizeForCompare(text: string): string {
  return text.replace(/[\s\u00a0\u200b\ufeff]+/g, ' ').trim();
}
