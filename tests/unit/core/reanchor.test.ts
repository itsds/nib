import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { changedRegion, mapOffset, moveThrough } from '../../../src/core/reanchor';

const span = (text: string, original: string, from = 0) => {
  const start = text.indexOf(original, from);
  return { start, end: start + original.length, original };
};

describe('changedRegion', () => {
  it('finds the one region two texts differ in', () => {
    expect(changedRegion('same', 'same')).toBeNull();
    expect(changedRegion('the cat', 'the fat cat')).toEqual({
      start: 4,
      beforeEnd: 4,
      afterEnd: 8,
    });
    expect(changedRegion('abc', 'abxc')).toEqual({ start: 2, beforeEnd: 2, afterEnd: 3 });
    expect(changedRegion('abxc', 'abc')).toEqual({ start: 2, beforeEnd: 3, afterEnd: 2 });
    expect(changedRegion('aa', 'aaa')).toEqual({ start: 2, beforeEnd: 2, afterEnd: 3 });
    expect(changedRegion('', 'new')).toEqual({ start: 0, beforeEnd: 0, afterEnd: 3 });
  });

  it('maps offsets: before stays, after moves, inside sticks to a side', () => {
    const change = changedRegion('one two three', 'one 2 three');
    expect(mapOffset(2, change, 'start')).toBe(2);
    expect(mapOffset(9, change, 'start')).toBe(7);
    expect(mapOffset(5, change, 'start')).toBe(4);
    expect(mapOffset(5, change, 'end')).toBe(5);
    expect(mapOffset(5, null, 'end')).toBe(5);
  });
});

describe('moveThrough', () => {
  const before = 'Teh cat sat on teh mat.';

  it('TIM-03: an edit before an issue moves it with its text', () => {
    const after = `Yesterday ${before}`;
    const moved = moveThrough([span(before, 'teh', 4)], before, after);
    expect(moved).toEqual([span(after, 'teh', 14)]);
    expect(after.slice(moved[0]?.start, moved[0]?.end)).toBe('teh');
  });

  it('an edit after an issue leaves it where it is, the same object', () => {
    const issue = span(before, 'Teh');
    const [kept] = moveThrough([issue], before, before.replace('mat', 'rug'));
    expect(kept).toBe(issue);
  });

  it('TIM-02: an edit inside an underlined word removes that issue', () => {
    expect(moveThrough([span(before, 'Teh')], before, before.replace('Teh', 'Tehe'))).toEqual([]);
    expect(moveThrough([span(before, 'Teh')], before, before.replace('Teh', 'The'))).toEqual([]);
    expect(moveThrough([span(before, 'Teh')], before, before.slice(1))).toEqual([]);
  });

  it('TIM-02: letters typed onto either end make another word: the issue goes', () => {
    const issue = span(before, 'teh', 4);
    expect(moveThrough([issue], before, before.replace('on teh', 'on tehs'))).toEqual([]);
    expect(moveThrough([issue], before, before.replace('on teh', 'on steh'))).toEqual([]);
    // Deleting the space joins it to the word before.
    expect(moveThrough([issue], before, before.replace('on teh', 'onteh'))).toEqual([]);
  });

  it('a space or punctuation typed next to it keeps it', () => {
    const issue = span(before, 'teh', 4);
    const spaced = before.replace('on teh', 'on  teh');
    expect(moveThrough([issue], before, spaced)).toEqual([span(spaced, 'teh', 4)]);
    const quoted = before.replace('teh mat', 'teh, mat');
    expect(moveThrough([issue], before, quoted)).toEqual([issue]);
  });

  it('a span already inside a word stays as long as that stays true', () => {
    const text = 'unbelievable';
    const inner = { start: 2, end: 6, original: 'beli' };
    expect(moveThrough([inner], text, `${text}!`)).toEqual([inner]);
  });

  it('drops a span that no longer reads its original (never the wrong words)', () => {
    const wrong = { start: 0, end: 3, original: 'cat' };
    expect(moveThrough([wrong], before, before)).toEqual([]);
    expect(moveThrough([{ start: 20, end: 30, original: 'x' }], 'short', 'shorter')).toEqual([]);
  });

  it('TIM-01 (fuzz): after any edits, every kept span reads its original at a word edge', () => {
    const words = ['teh', 'cat', 'sat', 'on', 'mat', 'the', 'a'];
    const word = fc.constantFrom(...words);
    fc.assert(
      fc.property(
        fc.array(word, { minLength: 1, maxLength: 12 }),
        fc.array(
          fc.record({ at: fc.nat(), cut: fc.nat({ max: 4 }), insert: fc.string({ maxLength: 4 }) }),
          { maxLength: 6 },
        ),
        (start, edits) => {
          let text = start.join(' ');
          const spans: { start: number; end: number; original: string }[] = [];
          for (const m of text.matchAll(/\bteh\b/g)) {
            spans.push({ start: m.index, end: m.index + 3, original: 'teh' });
          }
          let current = spans;
          for (const edit of edits) {
            const at = edit.at % (text.length + 1);
            const next = text.slice(0, at) + edit.insert + text.slice(at + edit.cut);
            current = moveThrough(current, text, next);
            text = next;
            for (const s of current) {
              expect(text.slice(s.start, s.end)).toBe('teh');
              expect(/[\p{L}\p{N}]/u.test(text.charAt(s.start - 1))).toBe(false);
              expect(/[\p{L}\p{N}]/u.test(text.charAt(s.end))).toBe(false);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
