import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { IndexMap, IndexMapBuilder, composeMaps } from '../../../src/core/indexmap';
import { foldForCompare, folded, normalizeText } from '../../../src/core/normalize';
import { graphemeSegments } from '../../../src/core/segment';

/** Characters that exercise every rule, mixed with plain text. */
const TRICKY = [
  'a',
  'b',
  'é',
  ' ',
  '\n',
  '\t',
  '\u00a0',
  '\u202f',
  '\u2009',
  '\u200b',
  '\u200c',
  '\u200d',
  '\ufeff',
  '\u00ad',
  '\u200f',
  'e\u0301',
  '\u0301',
  '\u1100\u1161',
  '😀',
  '👍🏽',
  '👨\u200d👩\u200d👧',
  '🇮🇳',
  '’',
  '“',
  '—',
  '…',
  'ש',
];
const trickyText = fc.array(fc.constantFrom(...TRICKY), { maxLength: 12 }).map((p) => p.join(''));

describe('IndexMap', () => {
  it('identity maps every offset to itself', () => {
    const map = IndexMap.identity('hello');
    for (let i = 0; i <= 5; i += 1) {
      expect(map.toTarget(i)).toBe(i);
      expect(map.toSource(i)).toBe(i);
    }
    expect(map.toTarget(99)).toBe(5);
    expect(map.toSource(-3)).toBe(0);
  });

  it('a removed character: both of its edges map to one target offset; bias picks the source edge', () => {
    const map = new IndexMapBuilder('ab_cd').keep(2).replace(1, '').build();
    expect(map.target).toBe('abcd');
    expect(map.toTarget(2)).toBe(2);
    expect(map.toTarget(3)).toBe(2);
    expect(map.toSource(2, 'start')).toBe(2);
    expect(map.toSource(2, 'end')).toBe(3);
    expect(map.toSource(3)).toBe(4);
  });

  it('a replaced run: offsets inside it go to its start or end', () => {
    const map = new IndexMapBuilder('x…y').keep(1).replace(1, '...').build();
    expect(map.target).toBe('x...y');
    expect(map.toSource(2, 'start')).toBe(1);
    expect(map.toSource(2, 'end')).toBe(2);
    expect(map.toTarget(2)).toBe(4);
    expect(map.toSource(5)).toBe(3);
  });

  it('an insertion and an empty text map cleanly', () => {
    const map = new IndexMapBuilder('ab').keep(1).replace(0, '++').build();
    expect(map.target).toBe('a++b');
    expect(map.toTarget(1, 'start')).toBe(1);
    expect(map.toTarget(1, 'end')).toBe(3);
    expect(map.toSource(2)).toBe(1);
    const empty = new IndexMapBuilder('').replace(0, '').build();
    expect(empty.toTarget(0)).toBe(0);
    expect(empty.toSource(0)).toBe(0);
    // A map made from no spans treats the whole text as one replaced run.
    const whole = new IndexMap('abc', 'xy', []);
    expect(whole.toSource(1, 'end')).toBe(3);
  });

  it('replacing text with itself is a plain keep', () => {
    const map = new IndexMapBuilder('abc').replace(2, 'ab').build();
    expect(map.spans).toEqual([{ src: 0, dst: 0, srcLen: 3, dstLen: 3, same: true }]);
  });

  it('composed maps go through both steps', () => {
    const first = new IndexMapBuilder('a_b').keep(1).replace(1, '').build();
    const second = new IndexMapBuilder('ab').keep(1).replace(0, '-').build();
    const both = composeMaps(first, second);
    expect(both.target).toBe('a-b');
    expect(both.toSource(3)).toBe(3);
    expect(both.toTarget(2, 'end')).toBe(2);
  });
});

describe('normalizeText (DOM text → model text)', () => {
  it('TXT-02: nbsp and runs of spaces become normal spaces, one for one', () => {
    const { text, map } = normalizeText('a\u00a0\u00a0b c');
    expect(text).toBe('a  b c');
    expect(map.toSource(3)).toBe(3);
    expect(map.toTarget(4)).toBe(4);
  });

  it('TXT-22: tabs, thin and narrow no-break spaces become a space with an exact map', () => {
    const { text, map } = normalizeText('a\tb\u2009c\u202fd');
    expect(text).toBe('a b c d');
    for (let i = 0; i <= text.length; i += 1) expect(map.toSource(i)).toBe(i);
  });

  it('TXT-03: zero-width characters and soft hyphens are left out of the model text, with a map around them', () => {
    const dom = 'he\u200bl\u00adlo\ufeff w\u2060orld';
    const { text, map } = normalizeText(dom);
    expect(text).toBe('hello world');
    // "l" after the zero-width space: model offset 2 is DOM offset 3.
    expect(map.toSource(2, 'end')).toBe(3);
    expect(dom.charAt(map.toSource(2, 'end'))).toBe('l');
    // "world" starts after the word joiner on the page.
    expect(dom.slice(map.toSource(7, 'end'))).toBe('orld');
  });

  it('TXT-03, TXT-04: a joiner inside an emoji sequence or non-Latin text stays; a stray one goes', () => {
    const family = '👨\u200d👩\u200d👧';
    expect(normalizeText(`hi ${family}`).text).toBe(`hi ${family}`);
    expect(normalizeText('ab\u200dcd').text).toBe('abcd');
    expect(normalizeText('क\u094d\u200dष').text).toBe('क\u094d\u200dष');
  });

  it('TXT-06: decomposed accents are composed (NFC), and map back to the whole letter', () => {
    const dom = 'cafe\u0301 au lait';
    const { text, map } = normalizeText(dom);
    expect(text).toBe('café au lait');
    expect(map.toSource(4)).toBe(5);
    expect(map.toSource(3)).toBe(3);
    expect(map.toTarget(4, 'start')).toBe(3);
    expect(map.toTarget(4, 'end')).toBe(4);
  });

  it('TXT-14: bidi marks are left out; RTL text keeps its logical order', () => {
    expect(normalizeText('\u200fשלום world').text).toBe('שלום world');
  });

  it('TXT-05: curly quotes, dashes and the ellipsis stay as you typed them', () => {
    expect(normalizeText('“Hi” — it’s…').text).toBe('“Hi” — it’s…');
  });

  it('property: model → DOM → model offsets round-trip at every grapheme edge, for both biases', () => {
    fc.assert(
      fc.property(trickyText, (dom) => {
        const { text, map } = normalizeText(dom);
        // Offsets inside a grapheme are never used (TXT-04): ranges snap to grapheme edges.
        const edges = new Set([...graphemeSegments(text)].map((g) => g.index));
        edges.add(text.length);
        let previous = 0;
        for (let i = 0; i <= text.length; i += 1) {
          for (const bias of ['start', 'end'] as const) {
            if (!edges.has(i)) continue;
            const back = map.toSource(i, bias);
            expect(back).toBeGreaterThanOrEqual(0);
            expect(back).toBeLessThanOrEqual(dom.length);
            expect(map.toTarget(back, bias)).toBe(i);
          }
          // Monotonic: later model offsets never map earlier on the page.
          const start = map.toSource(i, 'start');
          expect(start).toBeGreaterThanOrEqual(previous);
          previous = start;
        }
      }),
      { numRuns: 500 },
    );
  });

  it('property: the model text is NFC with no special spaces or invisible characters', () => {
    fc.assert(
      fc.property(trickyText, (dom) => {
        const { text } = normalizeText(dom);
        expect(text).toBe(text.normalize('NFC'));
        expect(text).not.toMatch(/[\t\u00a0\u2009\u202f\u200b\ufeff\u00ad\u200f]/);
        // Composing and dropping only ever shortens the text.
        expect(text.length).toBeLessThanOrEqual(dom.length);
      }),
      { numRuns: 500 },
    );
  });
});

describe('foldForCompare (TXT-05)', () => {
  it('straightens quotes and dashes, spells out the ellipsis, and squeezes whitespace', () => {
    expect(folded('“Hello” — it’s… fine\n\tnow')).toBe('"Hello" - it\'s... fine now');
    expect(folded('plain text')).toBe('plain text');
  });

  it('maps offsets back to the original text', () => {
    const map = foldForCompare('wait…  ok');
    expect(map.target).toBe('wait... ok');
    expect(map.toSource(7)).toBe(5);
    expect(map.toSource(8)).toBe(7);
  });

  it('property: folded offsets round-trip at every edge of a kept or replaced run', () => {
    fc.assert(
      fc.property(trickyText, (text) => {
        const map = foldForCompare(text);
        for (const span of map.spans) {
          for (const edge of [span.dst, span.dst + span.dstLen]) {
            expect(map.toTarget(map.toSource(edge, 'start'), 'start')).toBe(edge);
          }
        }
      }),
    );
  });
});
