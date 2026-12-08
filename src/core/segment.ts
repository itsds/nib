import { MAX_PARAGRAPH_CHARS, MIN_TEXT_TO_CHECK } from '../shared/constants';
import { hashText } from './hash';

/**
 * Paragraphs, sentences and graphemes of model text (docs/PLAN.md task 2.4).
 * Pure, no DOM.
 *
 * - A paragraph ends at a block boundary (each block of a rich editor) or a
 *   blank line. A single `\n` inside one (Shift+Enter, a newline in a
 *   textarea) is a line break that stays in it (TXT-19).
 * - Paragraph IDs come from their text, so an edit to one paragraph never
 *   changes the ID of another (stable IDs, used by the Phase 3 cache).
 * - Every boundary Nib uses is a grapheme boundary: an emoji, a flag or an
 *   accented letter is never cut (TXT-04).
 */

export type SkipReason = 'short' | 'rtl';

export interface Paragraph {
  /** Stable: the same text gets the same ID wherever it moves. */
  id: string;
  /** Model offsets of the trimmed paragraph text. */
  start: number;
  end: number;
  text: string;
  /** Why live checks leave it out, if they do. */
  skip?: SkipReason;
}

/** A piece of a paragraph sent for checking: at most MAX_PARAGRAPH_CHARS long (TXT-16). */
export interface CheckUnit {
  id: string;
  paragraphId: string;
  start: number;
  end: number;
  text: string;
  /** The text right before it in the same paragraph, for context. */
  contextBefore?: string;
}

/** Context kept before a split part of a long paragraph (TXT-16). */
export const CONTEXT_CHARS = 200;

const segmenters = new Map<Intl.SegmenterOptions['granularity'], Intl.Segmenter>();

function segmenter(granularity: 'grapheme' | 'word' | 'sentence'): Intl.Segmenter {
  let found = segmenters.get(granularity);
  if (!found) {
    found = new Intl.Segmenter('en', { granularity });
    segmenters.set(granularity, found);
  }
  return found;
}

/** Grapheme clusters (what you see as one character). */
export function graphemeSegments(text: string): Intl.Segments {
  return segmenter('grapheme').segment(text);
}

/** True when `offset` doesn't cut a grapheme in two. */
export function isGraphemeEdge(text: string, offset: number): boolean {
  if (offset <= 0 || offset >= text.length) return true;
  return graphemeSegments(text).containing(offset)?.index === offset;
}

/** The nearest grapheme boundary at or before (`start`) or at or after (`end`) `offset`. */
export function snapToGrapheme(text: string, offset: number, side: 'start' | 'end'): number {
  const at = Math.min(Math.max(0, offset), text.length);
  if (isGraphemeEdge(text, at)) return at;
  // `at` is inside a grapheme here, so one contains it.
  const { index, segment } = graphemeSegments(text).containing(at) as Intl.SegmentData;
  return side === 'start' ? index : index + segment.length;
}

/** Sentences of `text`, as offsets (Intl.Segmenter). Trailing spaces belong to their sentence. */
export function sentences(text: string): { start: number; end: number }[] {
  return Array.from(segmenter('sentence').segment(text), ({ index, segment }) => ({
    start: index,
    end: index + segment.length,
  }));
}

/** True when the span [start, end) of `text` crosses a line break (TXT-19). */
export function crossesLineBreak(text: string, start: number, end: number): boolean {
  return text.slice(start, end).includes('\n');
}

const RTL_LETTER =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const LETTER = /\p{L}/u;

/** More than half the letters are in a right-to-left script: not English, not checked (TXT-14). */
export function isMostlyRtl(text: string): boolean {
  let letters = 0;
  let rtl = 0;
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    letters += 1;
    if (RTL_LETTER.test(ch)) rtl += 1;
  }
  return letters > 0 && rtl * 2 > letters;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

function skipReason(text: string): SkipReason | undefined {
  if (isMostlyRtl(text)) return 'rtl';
  if (text.length < MIN_TEXT_TO_CHECK.chars || wordCount(text) < MIN_TEXT_TO_CHECK.words) {
    return 'short';
  }
  return undefined;
}

/** Offsets where a paragraph ends: block boundaries and blank lines. */
function paragraphCuts(
  text: string,
  blockBreaks: readonly number[],
): { at: number; end: number }[] {
  const cuts: { at: number; end: number }[] = [];
  for (const at of blockBreaks) {
    if (text.charAt(at) === '\n') cuts.push({ at, end: at + 1 });
  }
  // A blank line: a line break, optional spaces, another line break.
  const blank = /\n[ \t]*\n/g;
  for (let m = blank.exec(text); m; m = blank.exec(text)) {
    cuts.push({ at: m.index, end: m.index + m[0].length });
    blank.lastIndex = m.index + m[0].length - 1;
  }
  return cuts.sort((a, b) => a.at - b.at);
}

/**
 * The paragraphs of model text. `blockBreaks` are the model offsets of the
 * `\n`s that end a block (from the extraction); without them only blank
 * lines separate paragraphs, as in a textarea.
 */
export function paragraphs(text: string, blockBreaks: readonly number[] = []): Paragraph[] {
  const result: Paragraph[] = [];
  const seen = new Map<string, number>();
  const add = (from: number, to: number) => {
    let start = from;
    let end = to;
    while (start < end && /\s/.test(text.charAt(start))) start += 1;
    while (end > start && /\s/.test(text.charAt(end - 1))) end -= 1;
    if (end <= start) return;
    const body = text.slice(start, end);
    const base = `p${hashText(body)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const paragraph: Paragraph = { id: count ? `${base}.${count}` : base, start, end, text: body };
    const skip = skipReason(body);
    if (skip) paragraph.skip = skip;
    result.push(paragraph);
  };
  let from = 0;
  for (const cut of paragraphCuts(text, blockBreaks)) {
    if (cut.at < from) continue;
    add(from, cut.at);
    from = cut.end;
  }
  add(from, text.length);
  return result;
}

/**
 * Where to cut a run that is too long: the start of the last word that
 * begins within `max`, else any word boundary, else a grapheme boundary.
 */
function cutPoint(text: string, start: number, max: number): number {
  const limit = start + max;
  let wordStart = -1;
  let boundary = -1;
  // One character past the limit, so a boundary right at it is seen.
  for (const { index } of segmenter('word').segment(text.slice(start, limit + 1))) {
    const at = start + index;
    if (at <= start || at > limit || !isGraphemeEdge(text, at)) continue;
    boundary = at;
    if (/\s/.test(text.charAt(at - 1)) && !/\s/.test(text.charAt(at))) wordStart = at;
  }
  if (wordStart > start) return wordStart;
  if (boundary > start) return boundary;
  const snapped = snapToGrapheme(text, limit, 'start');
  // A single grapheme longer than the limit is kept whole.
  return snapped > start ? snapped : snapToGrapheme(text, start + 1, 'end');
}

/**
 * A paragraph as the parts sent for checking (TXT-16): itself when it fits,
 * otherwise whole sentences packed up to MAX_PARAGRAPH_CHARS, each with the
 * text before it as context. A sentence longer than that is cut at a word
 * boundary.
 */
export function checkUnits(paragraph: Paragraph, max = MAX_PARAGRAPH_CHARS): CheckUnit[] {
  const { text } = paragraph;
  const whole = { id: paragraph.id, paragraphId: paragraph.id };
  if (text.length <= max) return [{ ...whole, start: paragraph.start, end: paragraph.end, text }];

  // Sentences, with any longer than `max` cut down.
  const pieces: { start: number; end: number }[] = [];
  for (const sentence of sentences(text)) {
    let at = sentence.start;
    while (sentence.end - at > max) {
      const cut = cutPoint(text, at, max);
      pieces.push({ start: at, end: cut });
      at = cut;
    }
    pieces.push({ start: at, end: sentence.end });
  }
  const units: CheckUnit[] = [];
  let start = 0;
  let end = 0;
  const flush = () => {
    if (end <= start) return;
    const unit: CheckUnit = {
      id: `${paragraph.id}.${units.length}`,
      paragraphId: paragraph.id,
      start: paragraph.start + start,
      end: paragraph.start + end,
      text: text.slice(start, end),
    };
    if (start > 0) {
      const from = snapToGrapheme(text, Math.max(0, start - CONTEXT_CHARS), 'end');
      unit.contextBefore = text.slice(from, start);
    }
    units.push(unit);
    start = end;
  };
  for (const piece of pieces) {
    if (piece.end - start > max) flush();
    end = piece.end;
  }
  flush();
  return units;
}
