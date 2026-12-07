import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_DIFF_CELLS, tokenize, wordDiff } from '../../../src/core/diff';

const join = (parts: { type: string; text: string }[], keep: string[]) =>
  parts
    .filter((p) => keep.includes(p.type))
    .map((p) => p.text)
    .join('');

describe('word diff', () => {
  it('marks changed words only', () => {
    expect(wordDiff('I has a apple.', 'I have an apple.')).toEqual([
      { type: 'same', text: 'I ' },
      { type: 'del', text: 'has' },
      { type: 'add', text: 'have' },
      { type: 'same', text: ' ' },
      { type: 'del', text: 'a' },
      { type: 'add', text: 'an' },
      { type: 'same', text: ' apple.' },
    ]);
  });

  it('identical texts are one unchanged part; empty texts give nothing', () => {
    expect(wordDiff('Same text', 'Same text')).toEqual([{ type: 'same', text: 'Same text' }]);
    expect(wordDiff('', '')).toEqual([]);
    expect(wordDiff('', 'new')).toEqual([{ type: 'add', text: 'new' }]);
  });

  it('tokens are words, whitespace and single punctuation marks', () => {
    expect(tokenize("Don't stop, ok?")).toEqual(["Don't", ' ', 'stop', ',', ' ', 'ok', '?']);
  });

  it('property: the old parts rebuild the old text and the new parts the new text', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        const parts = wordDiff(a, b);
        expect(join(parts, ['same', 'del'])).toBe(a);
        expect(join(parts, ['same', 'add'])).toBe(b);
      }),
    );
  });

  it('a huge middle falls back to one deletion and one insertion', () => {
    const size = Math.ceil(Math.sqrt(MAX_DIFF_CELLS)) + 10;
    const a = Array.from({ length: size }, (_, i) => `a${i}`).join(' ');
    const b = Array.from({ length: size }, (_, i) => `b${i}`).join(' ');
    const parts = wordDiff(`start ${a} end`, `start ${b} end`);
    expect(parts.map((p) => p.type)).toEqual(['same', 'del', 'add', 'same']);
    expect(join(parts, ['same', 'add'])).toBe(`start ${b} end`);
  });
});
