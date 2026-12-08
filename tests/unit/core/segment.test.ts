import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hashText } from '../../../src/core/hash';
import {
  CONTEXT_CHARS,
  checkUnits,
  crossesLineBreak,
  graphemeSegments,
  isGraphemeEdge,
  isMostlyRtl,
  paragraphs,
  sentences,
  snapToGrapheme,
} from '../../../src/core/segment';
import { MAX_PARAGRAPH_CHARS } from '../../../src/shared/constants';

const texts = (list: { text: string }[]) => list.map((p) => p.text);

describe('hashText', () => {
  it('is stable and tells texts apart', () => {
    expect(hashText('hello')).toBe(hashText('hello'));
    expect(hashText('hello')).not.toBe(hashText('hellp'));
    expect(hashText('hello', 1)).not.toBe(hashText('hello'));
    expect(hashText('')).toMatch(/^[0-9a-z]+$/);
  });
});

describe('paragraphs', () => {
  it('TXT-19: in a textarea, blank lines separate paragraphs; a single newline stays inside one', () => {
    const list = paragraphs(
      'First paragraph is here.\n\n  Second one has\na line break.\n \nThird.',
    );
    expect(texts(list)).toEqual([
      'First paragraph is here.',
      'Second one has\na line break.',
      'Third.',
    ]);
    const second = list[1];
    expect(second && 'First paragraph is here.\n\n  Second one has'.indexOf('Second')).toBe(
      second?.start,
    );
  });

  it('TXT-01: in a rich editor, every block boundary ends a paragraph; a <br> does not', () => {
    const text = 'Line one is here.\nLine two is here.\nwith a break';
    // The first `\n` ends a block; the second is a <br> line break.
    expect(texts(paragraphs(text, [17]))).toEqual([
      'Line one is here.',
      'Line two is here.\nwith a break',
    ]);
  });

  it('IDs stay the same when another paragraph changes; repeats get their own ID', () => {
    const before = paragraphs('Alpha para one.\n\nBeta para two.\n\nAlpha para one.');
    const after = paragraphs('Alpha para one.\n\nBeta para two, edited.\n\nAlpha para one.');
    expect(after[0]?.id).toBe(before[0]?.id);
    expect(after[2]?.id).toBe(before[2]?.id);
    expect(after[1]?.id).not.toBe(before[1]?.id);
    expect(before[2]?.id).toBe(`${before[0]?.id}.1`);
  });

  it('TXT-14, TXT-17: right-to-left paragraphs and very short ones are marked, not dropped', () => {
    const list = paragraphs('Hi\n\nשלום לכולם, מה שלומכם היום?\n\nThis one is long enough.');
    expect(list.map((p) => p.skip)).toEqual(['short', 'rtl', undefined]);
    expect(isMostlyRtl('Hello שלום world')).toBe(false);
    expect(isMostlyRtl('مرحبا بك في البيت')).toBe(true);
    expect(isMostlyRtl('123 !!!')).toBe(false);
  });

  it('empty and whitespace-only text has no paragraphs', () => {
    expect(paragraphs('')).toEqual([]);
    expect(paragraphs('  \n\n \t\n')).toEqual([]);
  });
});

describe('sentences and line breaks', () => {
  it('splits sentences with Intl.Segmenter', () => {
    const text = 'One here. Two there? Three!';
    expect(sentences(text).map(({ start, end }) => text.slice(start, end))).toEqual([
      'One here. ',
      'Two there? ',
      'Three!',
    ]);
  });

  it('TXT-19: a span across a line break is flagged', () => {
    expect(crossesLineBreak('one\ntwo', 2, 5)).toBe(true);
    expect(crossesLineBreak('one\ntwo', 0, 3)).toBe(false);
  });
});

describe('graphemes (TXT-04)', () => {
  const samples = ['👍🏽', '👨\u200d👩\u200d👧', '🇮🇳', 'e\u0301', '😀', '\u1100\u1161'];

  it('TXT-04: never splits an emoji, skin tone, ZWJ sequence, flag, accent or surrogate pair', () => {
    for (const sample of samples) {
      const text = `a${sample}b`;
      for (let i = 2; i < 1 + sample.length; i += 1) {
        expect(isGraphemeEdge(text, i), `${sample} at ${i}`).toBe(false);
        expect(snapToGrapheme(text, i, 'start')).toBe(1);
        expect(snapToGrapheme(text, i, 'end')).toBe(1 + sample.length);
      }
      expect(isGraphemeEdge(text, 1)).toBe(true);
      expect(isGraphemeEdge(text, 1 + sample.length)).toBe(true);
    }
    expect(snapToGrapheme('ab', 9, 'end')).toBe(2);
    expect(snapToGrapheme('ab', -1, 'start')).toBe(0);
  });

  it('property: snapping always lands on a grapheme edge, on the asked side', () => {
    const text = fc
      .array(fc.constantFrom('a', ' ', ...samples), { maxLength: 10 })
      .map((p) => p.join(''));
    fc.assert(
      fc.property(text, fc.nat(), (value, n) => {
        const offset = value.length ? n % (value.length + 1) : 0;
        const edges = new Set([value.length, ...[...graphemeSegments(value)].map((g) => g.index)]);
        const start = snapToGrapheme(value, offset, 'start');
        const end = snapToGrapheme(value, offset, 'end');
        expect(edges.has(start) && edges.has(end)).toBe(true);
        expect(start).toBeLessThanOrEqual(offset);
        expect(end).toBeGreaterThanOrEqual(offset);
      }),
    );
  });
});

describe('checkUnits (TXT-16)', () => {
  it('a paragraph that fits is one unit with its own ID', () => {
    const [paragraph] = paragraphs('Short paragraph here.');
    if (!paragraph) throw new Error('no paragraph');
    expect(checkUnits(paragraph)).toEqual([
      {
        id: paragraph.id,
        paragraphId: paragraph.id,
        start: 0,
        end: 21,
        text: 'Short paragraph here.',
      },
    ]);
  });

  it('TXT-16: a paragraph over 2,000 characters is split by sentence, with the text before as context', () => {
    const sentence = 'This sentence is about fifty characters long, yes. ';
    const body = sentence.repeat(100).trim();
    const text = `Intro.\n\n${body}`;
    const paragraph = paragraphs(text)[1];
    if (!paragraph) throw new Error('no paragraph');
    const units = checkUnits(paragraph);
    expect(units.length).toBeGreaterThan(2);
    expect(units.map((u) => u.text).join('')).toBe(body);
    for (const [i, unit] of units.entries()) {
      expect(unit.text.length).toBeLessThanOrEqual(MAX_PARAGRAPH_CHARS);
      expect(unit.id).toBe(`${paragraph.id}.${i}`);
      expect(text.slice(unit.start, unit.end)).toBe(unit.text);
      // Every part starts at a sentence start.
      expect(unit.text.startsWith('This sentence')).toBe(true);
      if (i === 0) expect(unit.contextBefore).toBeUndefined();
      else {
        expect(unit.contextBefore?.length).toBe(CONTEXT_CHARS);
        expect(
          body.slice(0, unit.start - paragraph.start).endsWith(unit.contextBefore ?? '-'),
        ).toBe(true);
      }
    }
  });

  it('TXT-16: one endless sentence is cut at word boundaries', () => {
    const body = Array.from({ length: 700 }, (_, i) => `word${i}`).join(' ');
    const [paragraph] = paragraphs(body);
    if (!paragraph) throw new Error('no paragraph');
    const units = checkUnits(paragraph, 500);
    expect(units.map((u) => u.text).join('')).toBe(body);
    for (const unit of units) {
      expect(unit.text.length).toBeLessThanOrEqual(500);
      expect(unit.text).toMatch(/^word\d+/);
    }
  });

  it('TXT-04: a cut never splits a grapheme, even one longer than the limit', () => {
    const flags = '🇮🇳🇮🇳🇮🇳';
    const [paragraph] = paragraphs(flags);
    if (!paragraph) throw new Error('no paragraph');
    expect(checkUnits(paragraph, 3).map((u) => u.text)).toEqual(['🇮🇳', '🇮🇳', '🇮🇳']);
  });

  it('property: parts cover the paragraph exactly, fit the limit and never cut a grapheme', () => {
    const word = fc.constantFrom('a', 'bb', 'ccc', '👍🏽', '🇮🇳', 'e\u0301', 'é');
    const text = fc
      .array(fc.tuple(word, fc.constantFrom(' ', '. ', '', '! ')), { minLength: 1, maxLength: 80 })
      .map((parts) => parts.map(([w, sep]) => w + sep).join(''))
      .filter((value) => value.trim().length > 0);
    fc.assert(
      fc.property(text, fc.integer({ min: 8, max: 40 }), (value, max) => {
        const [paragraph] = paragraphs(value);
        if (!paragraph) return;
        const units = checkUnits(paragraph, max);
        expect(units.map((u) => u.text).join('')).toBe(paragraph.text);
        for (const unit of units) {
          expect(unit.text.length).toBeLessThanOrEqual(max);
          expect(isGraphemeEdge(value, unit.start)).toBe(true);
          expect(isGraphemeEdge(value, unit.end)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });
});
