import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type EditOptions, applyEdit, minimalEdit } from '../../../src/core/minimal-edit';
import { OBJECT_CHAR, foldChar, folded } from '../../../src/core/normalize';
import { isGraphemeEdge } from '../../../src/core/segment';

/**
 * TXT-05: a change of quotes and dashes only. The same length, and equal
 * character by character once each is folded with `foldChar`. Nothing is
 * squeezed: a change of spacing is not quote-only, as in `minimalEdit` and
 * `matchQuoteStyle` (issues.ts).
 */
function quoteOnly(original: string, replacement: string): boolean {
  if (original.length !== replacement.length) return false;
  for (let i = 0; i < original.length; i += 1) {
    if (foldChar(original.charAt(i)) !== foldChar(replacement.charAt(i))) return false;
  }
  return true;
}

/** Applies the minimal edit for the first `original` on the page → `replacement`, and returns the text. */
function fix(text: string, original: string, replacement: string, options?: EditOptions): string {
  const start = text.indexOf(original);
  const result = minimalEdit(text, start, start + original.length, replacement, options);
  if (!result.ok) throw new Error(result.reason);
  return applyEdit(text, result.edit);
}

function editOf(text: string, original: string, replacement: string) {
  const start = text.indexOf(original);
  return minimalEdit(text, start, start + original.length, replacement);
}

describe('minimalEdit', () => {
  it('changes only the characters that differ', () => {
    expect(editOf('I has a apple.', 'has', 'have')).toEqual({
      ok: true,
      edit: { start: 4, end: 5, text: 've' },
    });
    expect(editOf('Their going home', 'Their going', "They're going")).toEqual({
      ok: true,
      edit: { start: 3, end: 5, text: "y're" },
    });
    expect(editOf('see teh cat', 'teh', 'the')).toEqual({
      ok: true,
      edit: { start: 5, end: 7, text: 'he' },
    });
  });

  it('TXT-09: a replacement equal to the original is no edit', () => {
    expect(editOf('fine text', 'fine', 'fine')).toEqual({ ok: false, reason: 'unchanged' });
    expect(editOf('a\u00a0b', 'a\u00a0b', 'a\u00a0b')).toEqual({ ok: false, reason: 'unchanged' });
    expect(editOf('', '', '')).toEqual({ ok: false, reason: 'unchanged' });
  });

  it('APL-04: a fix inside formatting stays inside it', () => {
    // "a <b>apple</b>" → "an <b>apple</b>": only the space before the bold word changes side.
    expect(editOf('I ate a apple', 'a apple', 'an apple')).toEqual({
      ok: true,
      edit: { start: 7, end: 7, text: 'n' },
    });
  });

  it('APL-06: deleting a repeated word leaves one space', () => {
    expect(fix('I saw the the cat.', 'the the', 'the')).toBe('I saw the cat.');
    expect(fix('I saw the the cat.', 'the ', '')).toBe('I saw the cat.');
    // The model gave only the word: one adjacent space goes with it.
    expect(fix('I saw the the cat.', 'the', '')).toBe('I saw the cat.');
  });

  it('APL-06: no space is left before punctuation or at the start or end of a line', () => {
    expect(fix('It is very good.', 'very ', '')).toBe('It is good.');
    expect(fix('It is good really.', 'really', '')).toBe('It is good.');
    expect(fix('Basically it works', 'Basically', '')).toBe('it works');
    expect(fix('It works fine\nnext', 'fine', '')).toBe('It works\nnext');
    expect(fix('It works fine', 'fine', '')).toBe('It works');
    expect(fix('one\nSo it works', 'So', '')).toBe('one\nit works');
  });

  it('APL-06: deleting spaces only or part of a word takes nothing more', () => {
    expect(fix('the  cat', 'the  cat', 'the cat')).toBe('the cat');
    expect(fix('end  .', 'end  .', 'end .')).toBe('end .');
    expect(fix('a loool b', 'loool', 'lol')).toBe('a lol b');
    // Opt out: exactly the replacement, nothing else.
    expect(fix('I saw the the cat.', 'the', '', { tidySpaces: false })).toBe('I saw  the cat.');
  });

  it('APL-07: whitespace around a capital or punctuation fix is kept exactly', () => {
    expect(editOf('Hello.  the end', 'the end', 'The end')).toEqual({
      ok: true,
      edit: { start: 8, end: 9, text: 'T' },
    });
    expect(fix('end.\n\ti think so', 'i think', 'I think')).toBe('end.\n\tI think so');
    expect(fix('hello ,world', 'hello ,world', 'hello, world')).toBe('hello, world');
    expect(fix('Wait ...  what', 'Wait ...', 'Wait...')).toBe('Wait...  what');
  });

  it('TXT-05: your curly quotes and dashes stay when the fix is elsewhere', () => {
    expect(fix('it’s teh best — ok', 'it’s teh best — ok', "it's the best - ok")).toBe(
      'it’s the best — ok',
    );
    expect(fix('a\u00a0teh', 'a\u00a0teh', 'a the')).toBe('a\u00a0the');
    // A change that is only about quotes still applies.
    expect(fix('say “hi”', '“hi”', '"hi"')).toBe('say "hi"');
  });

  it('TXT-05: a fix that changes a quote and the spacing keeps your quote and applies the spacing', () => {
    // Found by the quotes-and-dashes property (seed -706404207): a straight
    // quote and one space → a curly quote and two spaces. Not quote-only, so
    // only the space is added and your straight quote stays.
    expect(editOf("' ", "' ", '’  ')).toEqual({ ok: true, edit: { start: 2, end: 2, text: ' ' } });
    expect(fix("' ", "' ", '’  ')).toBe("'  ");
    // The same the other way round: your curly quotes stay, the space is added.
    expect(editOf('“’ “', '“’ “', '"\'  “')).toEqual({
      ok: true,
      edit: { start: 3, end: 3, text: ' ' },
    });
    expect(fix('“’ “', '“’ “', '"\'  “')).toBe('“’  “');
  });

  it('TXT-04: an emoji or an accented letter is replaced whole, never cut', () => {
    expect(editOf('ok 👍🏽 now', '👍🏽', '👍🏿')).toEqual({
      ok: true,
      edit: { start: 3, end: 7, text: '👍🏿' },
    });
    expect(editOf('cafe au', 'cafe', 'cafe\u0301')).toEqual({
      ok: true,
      edit: { start: 3, end: 4, text: 'e\u0301' },
    });
    expect(fix('cafe\u0301 au', 'cafe\u0301', 'cafe\u0301s')).toBe('cafe\u0301s au');
    expect(editOf('flag 🇮🇳 x', '🇮🇳', '🇮🇹')).toEqual({
      ok: true,
      edit: { start: 5, end: 9, text: '🇮🇹' },
    });
  });

  it('APL-05: an edit that would change or remove a mention chip is refused', () => {
    const text = `ping ${OBJECT_CHAR} now`;
    expect(editOf(text, `ping ${OBJECT_CHAR}`, 'ping')).toEqual({ ok: false, reason: 'island' });
    expect(editOf(text, `${OBJECT_CHAR} now`, 'now')).toEqual({ ok: false, reason: 'island' });
    // A fix next to the chip leaves it alone.
    expect(fix(text, `ping ${OBJECT_CHAR} now`, `Ping ${OBJECT_CHAR} now`)).toBe(
      `Ping ${OBJECT_CHAR} now`,
    );
    // Taking a space with a deleted word never reaches into the chip.
    expect(fix(`${OBJECT_CHAR} um hi`, 'um', '')).toBe(`${OBJECT_CHAR} hi`);
  });
});

/** Plain characters, none of which fold. */
const plain = fc.constantFrom('a', 'b', 'c', ' ', '\n', 'é', 'e\u0301', '😀', '👍🏽', '.');
/** A text, a span on grapheme edges in it, and a replacement. */
const scenario = (chars: fc.Arbitrary<string>) =>
  fc
    .tuple(
      fc.array(chars, { maxLength: 8 }),
      fc.array(chars, { maxLength: 6 }),
      fc.array(chars, { maxLength: 8 }),
      fc.array(chars, { maxLength: 6 }),
    )
    .map(([before, original, after, replacement]) => ({
      before: before.join(''),
      original: original.join(''),
      after: after.join(''),
      replacement: replacement.join(''),
    }))
    // Graphemes are joined, so a span edge must still be an edge in the joined text.
    .filter(({ before, original, after }) => {
      const text = before + original + after;
      return (
        isGraphemeEdge(text, before.length) && isGraphemeEdge(text, before.length + original.length)
      );
    });

describe('minimalEdit: properties', () => {
  it('property: minimal edit plus apply equals the full replacement', () => {
    fc.assert(
      fc.property(scenario(plain), ({ before, original, after, replacement }) => {
        const text = before + original + after;
        const start = before.length;
        const result = minimalEdit(text, start, start + original.length, replacement, {
          tidySpaces: false,
        });
        if (original === replacement) {
          expect(result).toEqual({ ok: false, reason: 'unchanged' });
          return;
        }
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const { edit } = result;
        expect(applyEdit(text, edit)).toBe(before + replacement + after);
        // Inside the span, on grapheme edges before and after.
        expect(edit.start).toBeGreaterThanOrEqual(start);
        expect(edit.end).toBeLessThanOrEqual(start + original.length);
        const next = applyEdit(text, edit);
        for (const at of [edit.start, edit.end]) expect(isGraphemeEdge(text, at)).toBe(true);
        for (const at of [edit.start, edit.start + edit.text.length]) {
          expect(isGraphemeEdge(next, at)).toBe(true);
        }
        // Never larger than the full replacement.
        expect(edit.end - edit.start).toBeLessThanOrEqual(original.length);
        expect(edit.text.length).toBeLessThanOrEqual(replacement.length);
      }),
      { numRuns: 1000 },
    );
  });

  it('property: with quotes and dashes, the result equals the full replacement once folded', () => {
    const chars = fc.constantFrom('a', ' ', '’', "'", '“', '"', '—', '-', 'b');
    fc.assert(
      fc.property(scenario(chars), ({ before, original, after, replacement }) => {
        const text = before + original + after;
        const start = before.length;
        const result = minimalEdit(text, start, start + original.length, replacement, {
          tidySpaces: false,
        });
        const full = before + replacement + after;
        if (!result.ok) {
          expect(original).toBe(replacement);
          return;
        }
        const next = applyEdit(text, result.edit);
        expect(folded(next)).toBe(folded(full));
        // A quote-only change applies exactly.
        if (quoteOnly(original, replacement)) expect(next).toBe(full);
      }),
      { numRuns: 1000 },
    );
  });

  it('APL-06 property: deleting whole words never leaves a double or stray space', () => {
    const words = fc.array(fc.constantFrom('the', 'a', 'very', 'cat', 'sat', 'ok.'), {
      minLength: 1,
      maxLength: 8,
    });
    fc.assert(
      fc.property(words, fc.nat(), fc.nat(), (list, a, b) => {
        const from = a % list.length;
        const to = from + 1 + (b % (list.length - from));
        const text = list.join(' ');
        const start = list.slice(0, from).join(' ').length + (from ? 1 : 0);
        const original = list.slice(from, to).join(' ');
        const result = minimalEdit(text, start, start + original.length, '');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const next = applyEdit(text, result.edit);
        expect(next).toBe([...list.slice(0, from), ...list.slice(to)].join(' '));
        expect(next).not.toMatch(/ {2}|^ | $/);
      }),
      { numRuns: 500 },
    );
  });
});
