import { foldForCompare, folded } from './normalize';
import { crossesLineBreak, isGraphemeEdge } from './segment';

/**
 * Finds the text an issue is about (docs/PLAN.md task 2.6; section 3.3,
 * steps 6 and 7). The model copies `original` and a few words of context on
 * each side. Nib looks for `original`:
 *
 * 1. exactly as written;
 * 2. if that fails, in folded form (curly vs straight quotes, dashes, the
 *    ellipsis, runs of whitespace: TXT-05);
 * 3. with several matches, the one whose surrounding text matches the
 *    context (TXT-07).
 *
 * Anything uncertain is dropped: no match (TXT-08), several matches the
 * context can't tell apart (TXT-07), a match that would cut a grapheme
 * (TXT-04) or cross a line break (TXT-19). Pure, no DOM.
 */

export interface AnchorQuery {
  original: string;
  /** The model's `context_before`: words right before `original`. */
  before?: string;
  /** The model's `context_after`: words right after it. */
  after?: string;
}

export interface AnchorOptions {
  /** Search only inside [from, to) of the text (a paragraph). Context is read from the whole text. */
  from?: number;
  to?: number;
  /** Allow a span that crosses a line break. Default: no (TXT-19). */
  allowLineBreak?: boolean;
}

export interface AnchorMatch {
  start: number;
  end: number;
  /** `exact`: the text equals `original`; `folded`: equal once quotes, dashes and spaces are folded. */
  how: 'exact' | 'folded';
}

export type AnchorFailure = 'empty' | 'not-found' | 'ambiguous';

export type AnchorResult = { ok: true; match: AnchorMatch } | { ok: false; reason: AnchorFailure };

/** How much text before and after a match its context is compared with. */
const CONTEXT_WINDOW = 200;

/** The compared form of context: folded, without any whitespace. */
function squeeze(text: string): string {
  return folded(text).replace(/\s+/g, '');
}

function allIndexes(haystack: string, needle: string): number[] {
  const found: number[] = [];
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
    found.push(at);
  }
  return found;
}

function exactMatches(text: string, original: string, from: number, to: number): AnchorMatch[] {
  return allIndexes(text.slice(from, to), original).map((at) => ({
    start: from + at,
    end: from + at + original.length,
    how: 'exact' as const,
  }));
}

function foldedMatches(text: string, original: string, from: number, to: number): AnchorMatch[] {
  const region = foldForCompare(text.slice(from, to));
  const needle = folded(original);
  if (!needle.trim()) return [];
  const matches: AnchorMatch[] = [];
  for (const at of allIndexes(region.target, needle)) {
    const start = from + region.toSource(at, 'start');
    const end = from + region.toSource(at + needle.length, 'end');
    // Only where the folded match lines up with whole characters of the text.
    if (folded(text.slice(start, end)) === needle) matches.push({ start, end, how: 'folded' });
  }
  return matches;
}

/** 0, 1 or 2: how many sides of the match agree with the model's context. */
function contextScore(text: string, match: AnchorMatch, query: AnchorQuery): number {
  let score = 0;
  const before = squeeze(query.before ?? '');
  const after = squeeze(query.after ?? '');
  if (
    before &&
    squeeze(text.slice(Math.max(0, match.start - CONTEXT_WINDOW), match.start)).endsWith(before)
  ) {
    score += 1;
  }
  if (after && squeeze(text.slice(match.end, match.end + CONTEXT_WINDOW)).startsWith(after)) {
    score += 1;
  }
  return score;
}

/** Find `query.original` in `text`. See the module comment for the rules. */
export function anchor(
  text: string,
  query: AnchorQuery,
  options: AnchorOptions = {},
): AnchorResult {
  const { original } = query;
  if (!original.trim()) return { ok: false, reason: 'empty' };
  const from = Math.max(0, options.from ?? 0);
  const to = Math.min(text.length, options.to ?? text.length);

  let matches = exactMatches(text, original, from, to);
  if (matches.length === 0) matches = foldedMatches(text, original, from, to);
  matches = matches.filter(
    (m) =>
      isGraphemeEdge(text, m.start) &&
      isGraphemeEdge(text, m.end) &&
      (options.allowLineBreak === true || !crossesLineBreak(text, m.start, m.end)),
  );
  if (matches.length === 0) return { ok: false, reason: 'not-found' };
  if (matches.length === 1) return { ok: true, match: matches[0] as AnchorMatch };

  // Several: the context decides, or nothing does.
  const scored = matches.map((match) => ({ match, score: contextScore(text, match, query) }));
  const best = Math.max(...scored.map((s) => s.score));
  const winners = scored.filter((s) => s.score === best);
  if (best === 0 || winners.length !== 1) return { ok: false, reason: 'ambiguous' };
  return { ok: true, match: (winners[0] as (typeof scored)[number]).match };
}
