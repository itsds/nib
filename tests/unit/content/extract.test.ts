// @vitest-environment happy-dom
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { OBJECT_CHAR, type Piece, extract } from '../../../src/content/textmodel/extract';
import { editable } from '../../helpers/fake-editing';

beforeEach(() => {
  document.body.replaceChildren();
});

const text = (markup: string, options = {}) => extract(editable(markup), options).text;

/** What each piece stands for, rebuilt from the DOM. */
function pieceText(piece: Piece): string {
  switch (piece.kind) {
    case 'text':
      return piece.node.data.slice(piece.from, piece.from + piece.end - piece.start);
    case 'space':
      return ' ';
    case 'break':
      return '\n';
    case 'object':
      return OBJECT_CHAR;
  }
}

describe('extract: blocks and line breaks', () => {
  it('TXT-01: blocks and <br> become line breaks; the HTML indentation is not text', () => {
    const host = editable(`
      <div>first paragraph has a error.</div>
      <div>second   paragraph
        too.</div>
      <p>line one<br>line two</p>
    `);
    const result = extract(host);
    expect(result.text).toBe(
      'first paragraph has a error.\nsecond paragraph too.\nline one\nline two',
    );
    // The `\n` from <br> is a line break inside its paragraph, not a block boundary (TXT-19).
    expect(result.blockBreaks.map((at) => result.text.slice(0, at).split('\n').length)).toEqual([
      1, 2,
    ]);
  });

  it('TXT-01: an empty line (<div><br></div>) stays; a <br> that ends a block adds nothing', () => {
    expect(text('<div>Hello</div><div><br></div><div>Second</div>')).toBe('Hello\n\nSecond');
    expect(text('<div>abc<br></div><div>def</div>')).toBe('abc\ndef');
    expect(text('<p>abc<br><br></p><p>def</p>')).toBe('abc\n\ndef');
    expect(text('<p>end<br class="ProseMirror-trailingBreak"></p>')).toBe('end');
    expect(text('<div><div><div>deep</div></div><div>next</div></div>')).toBe('deep\nnext');
  });

  it('TXT-01: spaces between inline elements collapse as CSS does; nbsp is kept', () => {
    expect(text('<b>bold</b> <i>italic</i>  end ')).toBe('bold italic end');
    expect(text('a&nbsp;&nbsp;b')).toBe('a\u00a0\u00a0b');
    expect(text('one <span> two</span>')).toBe('one two');
    expect(text('  <div>  lead</div>')).toBe('lead');
  });

  it('TXT-19: preserved newlines (white-space: pre-wrap) are line breaks, spaces stay', () => {
    const host = editable('<div style="white-space: pre-wrap">a  b\nc</div>');
    const result = extract(host);
    expect(result.text).toBe('a  b\nc');
    expect(result.blockBreaks).toEqual([]);
  });

  it('TXT-18: list items and table cells are lines of their own', () => {
    expect(text('<ul><li>first item</li><li>second item</li></ul><p>after</p>')).toBe(
      'first item\nsecond item\nafter',
    );
    expect(text('<table><tr><td>a cell</td><td>b cell</td></tr></table>')).toBe('a cell\nb cell');
  });
});

describe('extract: what is left out', () => {
  it('TXT-12: hidden, aria-hidden ghost text, display:none, scripts and quirk placeholders are skipped', () => {
    const markup =
      'Visible<span hidden>secret</span> text<span aria-hidden="true"> ghost words</span>' +
      '<span style="display: none">none</span><style>p{}</style><script>1</script>' +
      '<span class="ph">Type a message</span> end';
    expect(text(markup, { hidden: '.ph' })).toBe('Visible text end');
  });

  it('TXT-12: text whose parent is visibility:hidden is skipped', () => {
    expect(text('a <span style="visibility: hidden">hidden</span> b')).toBe('a b');
  });

  it('TXT-13: Gmail quotes and signatures and Outlook reply history are left out', () => {
    expect(
      text(
        '<div>hi sam, can we meet tomorow?</div><div class="gmail_signature">-- Alex</div>' +
          '<div class="gmail_quote">On Monday Sam wrote: old text.</div>',
      ),
    ).toBe('hi sam, can we meet tomorow?');
    expect(
      text('<div>Reply here.</div><div id="divRplyFwdMsg">From: Sam</div><div>history</div>'),
    ).toBe('Reply here.\nhistory');
    expect(text('<div>Mine.</div><blockquote type="cite">theirs</blockquote>')).toBe('Mine.');
    // A site quirk can add its own markers.
    expect(text('<div>Body.</div><div class="sig">Sig</div>', { exclude: '.sig' })).toBe('Body.');
  });
});

describe('extract: objects', () => {
  it('FLD-16: a contenteditable=false mention is one object character', () => {
    const host = editable(
      'ping <span class="mention" contenteditable="false">@sam <b>Smith</b></span> now',
    );
    const result = extract(host);
    expect(result.text).toBe(`ping ${OBJECT_CHAR} now`);
    const object = result.pieces.find((p) => p.kind === 'object');
    expect(object?.kind === 'object' && object.el.className).toBe('mention');
  });

  it('TXT-20: emoji drawn as images are one object character each', () => {
    expect(text('hi <img alt="😀" src="data:,"><img alt="👍" src="data:,">!')).toBe(
      `hi ${OBJECT_CHAR}${OBJECT_CHAR}!`,
    );
  });

  it('FLD-16: quirks can mark more elements as opaque; a block island keeps its own line', () => {
    expect(text('a <span data-void="true">chip</span> b', { opaque: '[data-void]' })).toBe(
      `a ${OBJECT_CHAR} b`,
    );
    expect(text('<p>before</p><div contenteditable="false">card</div><p>after</p>')).toBe(
      `before\n${OBJECT_CHAR}\nafter`,
    );
  });

  it('an <hr> separates blocks and adds no text', () => {
    expect(text('<p>one</p><hr><p>two</p>')).toBe('one\ntwo');
  });
});

describe('extract: the offset map', () => {
  it('pieces cover the text in order, with no gaps, and each matches the DOM', () => {
    const host = editable(
      '<p>i has a <b>apple</b>.  Their going</p><p>See <a href="#">the link</a>&nbsp;now 🙂 ' +
        '<span contenteditable="false">@sam</span>.</p><ul><li>first</li></ul><p>one<br>two</p>',
    );
    const result = extract(host);
    let at = 0;
    for (const piece of result.pieces) {
      expect(piece.start).toBe(at);
      at = piece.end;
    }
    expect(at).toBe(result.text.length);
    expect(result.pieces.map(pieceText).join('')).toBe(result.text);
  });

  it('property: for any DOM made of text, inline, block, <br> and island elements, pieces rebuild the text', () => {
    type Tree = string | { tag: 'b' | 'div' | 'p' | 'br' | 'chip'; children: Tree[] };
    const leaf = fc
      .array(fc.constantFrom('a', 'b', ' ', '\n', '\u00a0', 'é', '😀'), { maxLength: 6 })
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
      if (node.tag === 'br') {
        parent.appendChild(document.createElement('br'));
        return;
      }
      const el = document.createElement(node.tag === 'chip' ? 'span' : node.tag);
      if (node.tag === 'chip') el.setAttribute('contenteditable', 'false');
      for (const child of node.children) build(child, el);
      parent.appendChild(el);
    };

    fc.assert(
      fc.property(fc.array(tree, { maxLength: 5 }), (trees) => {
        document.body.replaceChildren();
        const host = editable('');
        for (const t of trees) build(t, host);
        const result = extract(host);
        expect(result.pieces.map(pieceText).join('')).toBe(result.text);
        // A leading empty line can be real (<br> first); a trailing one never shows.
        // Collapsed spaces never start or end a line.
        expect(result.text).not.toMatch(/\n$|\n | \n|^ | $/);
        for (const at of result.blockBreaks) expect(result.text.charAt(at)).toBe('\n');
        for (const piece of result.pieces) {
          if (piece.kind === 'break') {
            for (const point of [piece.before, piece.after]) {
              expect(point.offset).toBeLessThanOrEqual(
                point.node.nodeType === Node.TEXT_NODE
                  ? (point.node as Text).length
                  : point.node.childNodes.length,
              );
            }
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
