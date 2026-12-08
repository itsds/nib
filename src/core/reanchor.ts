/**
 * Keeping issues on the right words while the text changes (docs/PLAN.md
 * section 3.3, steps 2 and 7; task 3.5). Pure, no DOM.
 *
 * Two texts are compared once: their common start and end are kept, and the
 * one region between is what changed. Several edits in a row make one wider
 * region, which only drops more, never less. An issue then:
 *
 * - lies before or after the change: it moves with its text (TIM-03);
 * - overlaps the change, or the change joins letters onto its word: it is
 *   dropped (TIM-01, TIM-02).
 *
 * Every issue kept is checked against the new text: its span must still read
 * exactly `original`. An underline never lands on the wrong words.
 */

/** `[start, beforeEnd)` of the old text became `[start, afterEnd)` of the new one. */
export interface TextChange {
  start: number;
  beforeEnd: number;
  afterEnd: number;
}

export interface SpanOf {
  start: number;
  end: number;
  original: string;
}

/** The one region where two texts differ, or null when they are equal. */
export function changedRegion(before: string, after: string): TextChange | null {
  if (before === after) return null;
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let tail = 0;
  while (
    tail < shorter - start &&
    before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)
  ) {
    tail += 1;
  }
  return { start, beforeEnd: before.length - tail, afterEnd: after.length - tail };
}

/** Where an offset of the old text is in the new one. Inside the change it sticks to `side`. */
export function mapOffset(at: number, change: TextChange | null, side: 'start' | 'end'): number {
  if (!change || at <= change.start) return at;
  if (at >= change.beforeEnd) return at + change.afterEnd - change.beforeEnd;
  return side === 'start' ? change.start : change.afterEnd;
}

const WORD = /[\p{L}\p{N}\p{M}_'’]/u;

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && char !== '' && WORD.test(char);
}

/** Does a word run on past the span's edges? */
function joins(text: string, start: number, end: number): [boolean, boolean] {
  return [
    isWordChar(text.charAt(start - 1)) && isWordChar(text.charAt(start)),
    isWordChar(text.charAt(end - 1)) && isWordChar(text.charAt(end)),
  ];
}

/**
 * Issues of `before` placed in `after`. Issues the change touches are
 * dropped; the others keep their text. Order is kept.
 */
export function moveThrough<T extends SpanOf>(
  spans: readonly T[],
  before: string,
  after: string,
  change: TextChange | null = changedRegion(before, after),
): T[] {
  const out: T[] = [];
  for (const span of spans) {
    let start = span.start;
    let end = span.end;
    if (change) {
      // Overlapping the change, or a change inside it (TIM-02).
      if (span.start < change.beforeEnd && span.end > change.start) continue;
      // After the change (text inserted right at its start included): it moves.
      if (span.start >= change.beforeEnd) {
        const delta = change.afterEnd - change.beforeEnd;
        start += delta;
        end += delta;
      }
    }
    if (start < 0 || end > after.length || after.slice(start, end) !== span.original) continue;
    // "teh" + "s" is another word: the change joined letters onto it.
    const [wasStart, wasEnd] = joins(before, span.start, span.end);
    const [isStart, isEnd] = joins(after, start, end);
    if (wasStart !== isStart || wasEnd !== isEnd) continue;
    out.push(start === span.start ? span : { ...span, start, end });
  }
  return out;
}
