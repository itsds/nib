import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { anchor } from '../../../src/core/anchor';
import { folded } from '../../../src/core/normalize';

function span(text: string, result: ReturnType<typeof anchor>): string | null {
  return result.ok ? text.slice(result.match.start, result.match.end) : null;
}

describe('anchor', () => {
  it('finds a unique original exactly', () => {
    const text = 'I has a apple. Their going to the park.';
    const result = anchor(text, { original: 'Their going', before: 'apple.', after: 'to' });
    expect(result).toEqual({ ok: true, match: { start: 15, end: 26, how: 'exact' } });
  });

  it('a unique match is kept even when the context drifted (you kept typing)', () => {
    expect(span('Now teh end.', anchor('Now teh end.', { original: 'teh', before: 'At' }))).toBe(
      'teh',
    );
  });

  it('TXT-05: straight vs curly quotes, dashes and the ellipsis still match, on your own characters', () => {
    const text = 'Well… it’s teh best — “really”.';
    const quote = anchor(text, { original: "it's teh" });
    expect(quote.ok && quote.match.how).toBe('folded');
    expect(span(text, quote)).toBe('it’s teh');
    expect(span(text, anchor(text, { original: 'Well... it' }))).toBe('Well… it');
    expect(span(text, anchor(text, { original: 'best - "really"' }))).toBe('best — “really”');
  });

  it('TXT-05: a different number of spaces still matches', () => {
    const text = 'one  two three';
    expect(span(text, anchor(text, { original: 'one two' }))).toBe('one  two');
  });

  it('TXT-07: the same phrase twice: the context picks the right one', () => {
    const text = 'I saw the the cat and the the dog.';
    const second = anchor(text, { original: 'the the', before: 'cat and', after: 'dog.' });
    expect(second.ok && second.match.start).toBe(text.lastIndexOf('the the'));
    const first = anchor(text, { original: 'the the', before: 'I saw', after: 'cat' });
    expect(first.ok && first.match.start).toBe(text.indexOf('the the'));
    // One side is enough when it tells them apart.
    const byAfter = anchor(text, { original: 'the the', after: 'dog' });
    expect(byAfter.ok && byAfter.match.start).toBe(text.lastIndexOf('the the'));
  });

  it('TXT-07: still ambiguous after the context: dropped', () => {
    const text = 'go to to the shop, go to to the shop';
    expect(anchor(text, { original: 'to to' })).toEqual({ ok: false, reason: 'ambiguous' });
    expect(anchor(text, { original: 'to to', before: 'go', after: 'the shop' })).toEqual({
      ok: false,
      reason: 'ambiguous',
    });
    expect(anchor(text, { original: 'to to', before: 'nothing like it' })).toEqual({
      ok: false,
      reason: 'ambiguous',
    });
  });

  it('TXT-08: an original that is not in the text is dropped', () => {
    expect(anchor('I have an apple.', { original: 'I has' })).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(anchor('text', { original: '  ' })).toEqual({ ok: false, reason: 'empty' });
  });

  it('TXT-04: a match that would cut an emoji or an accent is dropped', () => {
    expect(anchor('Nice 👍🏽 work', { original: '👍' })).toEqual({ ok: false, reason: 'not-found' });
    expect(anchor('cafe\u0301 now', { original: 'cafe' })).toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(span('Nice 👍🏽 work', anchor('Nice 👍🏽 work', { original: '👍🏽' }))).toBe('👍🏽');
  });

  it('TXT-19: a span across a line break is dropped unless allowed', () => {
    const text = 'the end\nnext line';
    expect(anchor(text, { original: 'end\nnext' })).toEqual({ ok: false, reason: 'not-found' });
    expect(span(text, anchor(text, { original: 'end\nnext' }, { allowLineBreak: true }))).toBe(
      'end\nnext',
    );
  });

  it('searches only the given paragraph, but reads context around it', () => {
    const text = 'Their going.\nTheir going too.';
    const second = { from: 13, to: text.length };
    const result = anchor(text, { original: 'Their going', before: 'going.' }, second);
    expect(result.ok && result.match.start).toBe(13);
    expect(anchor(text, { original: 'Their going' }, { from: 0, to: 12 }).ok).toBe(true);
  });

  it('property: a returned span always equals original once folded', () => {
    const word = fc.constantFrom('the', 'teh', 'it’s', "it's", '—', '-', '…', '...', 'a', '👍🏽');
    const sentence = fc
      .array(fc.tuple(word, fc.constantFrom(' ', '  ', '\n', ', ')), { maxLength: 12 })
      .map((parts) => parts.map(([w, s]) => w + s).join(''));
    const original = fc
      .array(fc.tuple(word, fc.constantFrom(' ', '')), { minLength: 1, maxLength: 3 })
      .map((parts) => parts.map(([w, s]) => w + s).join(''));
    fc.assert(
      fc.property(sentence, original, fc.string({ maxLength: 8 }), (text, needle, before) => {
        const result = anchor(text, { original: needle, before });
        if (result.ok) {
          expect(folded(text.slice(result.match.start, result.match.end))).toBe(folded(needle));
        }
      }),
      { numRuns: 500 },
    );
  });

  it('property: a phrase that occurs once (and on one line) is always found', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom('a', 'b', 'c', ' ', '\n'), maxLength: 30 }),
        fc.nat(),
        fc.integer({ min: 1, max: 6 }),
        (text, at, length) => {
          const start = text.length ? at % text.length : 0;
          const needle = text.slice(start, start + length);
          if (!needle.trim() || needle.includes('\n')) return;
          if (text.indexOf(needle) !== text.lastIndexOf(needle)) return;
          if (folded(text).indexOf(folded(needle)) !== folded(text).lastIndexOf(folded(needle))) {
            return;
          }
          const result = anchor(text, { original: needle });
          expect(result.ok && result.match.start).toBe(start);
        },
      ),
      { numRuns: 500 },
    );
  });
});
