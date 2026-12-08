// @vitest-environment happy-dom
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { normalizeText } from '../../../src/core/normalize';
import { extract } from '../../../src/content/textmodel/extract';
import {
  comparePoints,
  domRange,
  offsetAt,
  offsetsFor,
  pointAt,
  rangeFor,
  valueOffsets,
} from '../../../src/content/textmodel/ranges';
import { editable } from '../../helpers/fake-editing';

beforeEach(() => {
  document.body.replaceChildren();
});

/** The DOM text a Range covers, read straight from the nodes. */
function covered(range: Range): string {
  return range.toString();
}

describe('DOM text offsets ↔ DOM points', () => {
  it('TXT-01: a Range over a word inside formatting starts and ends in its text nodes', () => {
    const host = editable('<p>i has a <b>apple</b>. Their going</p><p>second</p>');
    const ex = extract(host);
    const at = ex.text.indexOf('apple');
    const range = domRange(ex, at, at + 5);
    expect(covered(range)).toBe('apple');
    expect(range.startContainer.nodeValue).toBe('apple');
    expect(offsetAt(ex, { node: range.startContainer, offset: range.startOffset })).toBe(at);
    expect(offsetAt(ex, { node: range.endContainer, offset: range.endOffset })).toBe(at + 5);
  });

  it('TXT-01: a Range across a paragraph break covers both sides', () => {
    const host = editable('<p>one two</p><p>three four</p>');
    const ex = extract(host);
    const range = domRange(ex, ex.text.indexOf('two'), ex.text.indexOf('three') + 5);
    expect(covered(range)).toBe('twothree');
  });

  it('FLD-16: an island is one character; a point inside it maps to just after it', () => {
    const host = editable('ping <span contenteditable="false">@sam</span> now');
    const ex = extract(host);
    const chip = host.querySelector('span') as HTMLElement;
    const range = domRange(ex, 5, 6);
    expect(range.cloneContents().querySelector('span')?.textContent).toBe('@sam');
    expect(offsetAt(ex, { node: chip.firstChild as Text, offset: 2 })).toBe(6);
  });

  it('collapsed whitespace maps to its one space; dropped whitespace maps to the next character', () => {
    const host = editable('<div>  lead   word</div>');
    const ex = extract(host);
    expect(ex.text).toBe('lead word');
    const node = host.querySelector('div')?.firstChild as Text;
    expect(offsetAt(ex, { node, offset: 0 })).toBe(0);
    expect(offsetAt(ex, { node, offset: 6 })).toBe(4);
    expect(offsetAt(ex, { node, offset: 7 })).toBe(5);
    expect(offsetAt(ex, { node, offset: 9 })).toBe(5);
    expect(pointAt(ex, 5, 'end')).toEqual({ node, offset: 9 });
  });

  it('an empty field maps everything to the host', () => {
    const host = editable('');
    const ex = extract(host);
    expect(pointAt(ex, 0, 'start')).toEqual({ node: host, offset: 0 });
    expect(offsetAt(ex, { node: host, offset: 0 })).toBe(0);
  });

  it('points are compared in document order', () => {
    const host = editable('<b>a</b><i>b</i>');
    const a = host.querySelector('b')?.firstChild as Text;
    const b = host.querySelector('i')?.firstChild as Text;
    expect(comparePoints({ node: a, offset: 0 }, { node: b, offset: 0 })).toBe(-1);
    expect(comparePoints({ node: b, offset: 1 }, { node: a, offset: 1 })).toBe(1);
    expect(comparePoints({ node: a, offset: 1 }, { node: a, offset: 1 })).toBe(0);
  });

  it('property: every offset round-trips through a DOM point, on both sides', () => {
    type Tree = string | { tag: 'b' | 'div' | 'p' | 'br' | 'chip'; children: Tree[] };
    const leaf = fc
      .array(fc.constantFrom('a', 'b', ' ', '\n', 'é', '😀'), { maxLength: 5 })
      .map((chars) => chars.join(''));
    const tree: fc.Arbitrary<Tree> = fc.letrec<{ node: Tree }>((tie) => ({
      node: fc.oneof(
        { depthSize: 'small', withCrossShrink: true },
        leaf,
        fc.record({
          tag: fc.constantFrom('b', 'div', 'p', 'br', 'chip'),
          children: fc.array(tie('node'), { maxLength: 3 }),
        }),
      ),
    })).node;
    const build = (node: Tree, parent: Node) => {
      if (typeof node === 'string') {
        parent.appendChild(document.createTextNode(node));
        return;
      }
      const el = document.createElement(node.tag === 'chip' ? 'span' : node.tag);
      if (node.tag === 'chip') el.setAttribute('contenteditable', 'false');
      if (node.tag !== 'br') for (const child of node.children) build(child, el);
      parent.appendChild(el);
    };
    fc.assert(
      fc.property(fc.array(tree, { maxLength: 5 }), (trees) => {
        document.body.replaceChildren();
        const host = editable('');
        for (const t of trees) build(t, host);
        const ex = extract(host);
        for (let i = 0; i <= ex.text.length; i += 1) {
          expect(offsetAt(ex, pointAt(ex, i, 'start'))).toBe(i);
          expect(offsetAt(ex, pointAt(ex, i, 'end'))).toBe(i);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('model offsets ↔ DOM Ranges', () => {
  it('TXT-03: a span next to a zero-width space leaves it outside, so an edit never deletes it', () => {
    const host = editable('one\u200b two\u200b');
    const ex = extract(host);
    const { text, map } = normalizeText(ex.text);
    expect(text).toBe('one two');
    const range = rangeFor(ex, map, 4, 7);
    expect(covered(range)).toBe('two');
    expect(offsetsFor(ex, map, range)).toEqual({ start: 4, end: 7 });
  });

  it('TXT-02: nbsp in the page is a space in the model, at the same offset', () => {
    const host = editable('a&nbsp;&nbsp;big cat');
    const ex = extract(host);
    const { text, map } = normalizeText(ex.text);
    expect(text).toBe('a  big cat');
    expect(covered(rangeFor(ex, map, 3, 6))).toBe('big');
  });

  it('TXT-06: a decomposed accent is covered whole', () => {
    const host = editable('cafe\u0301 now');
    const ex = extract(host);
    const { text, map } = normalizeText(ex.text);
    expect(text).toBe('café now');
    expect(covered(rangeFor(ex, map, 0, 4))).toBe('cafe\u0301');
  });

  it('a collapsed selection gives one offset', () => {
    const host = editable('hello there');
    const ex = extract(host);
    const { map } = normalizeText(ex.text);
    const range = document.createRange();
    range.setStart(host.firstChild as Text, 5);
    expect(offsetsFor(ex, map, range)).toEqual({ start: 5, end: 5 });
    expect(covered(rangeFor(ex, map, 5, 5))).toBe('');
  });

  it('text controls: model offsets become value offsets, invisible edges left out', () => {
    const { map } = normalizeText('\u200bhi there');
    expect(valueOffsets(map, 0, 2)).toEqual({ start: 1, end: 3 });
    expect(valueOffsets(map, 3, 3)).toEqual({ start: 4, end: 4 });
  });
});
