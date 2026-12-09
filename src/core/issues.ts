import { MAX_ISSUES_PER_PARAGRAPH } from '../shared/constants';
import type { Issue, LiveIssue } from '../shared/messages';
import type { Category, Settings } from '../shared/settings';
import { anchor } from './anchor';
import { hashText } from './hash';
import { maskSpans, touchesMask } from './mask';

/**
 * The issue pipeline (docs/PLAN.md section 3.3, step 6; tasks 3.3 and 3.4).
 * It turns the model's raw issues for one unit of text into the issues a
 * content script draws, in this order:
 *
 * 1. anchor: find `original` in the text, using its context; drop it if it
 *    isn't there or can't be placed with certainty (TXT-07, TXT-08);
 * 2. tidy the fixes: at most 3, in the quote style the text already uses
 *    (TXT-05); a fix equal to the original, or different only in spacing,
 *    goes, and an issue left without a fix is dropped (TXT-09);
 * 3. masks: drop issues that touch a URL, code, a path, a mention… (TXT-11);
 * 4. dictionary and dismissed issues (LLM-03, USR-02);
 * 5. categories you turned off, and confidence below your threshold;
 * 6. overlaps: keep the higher-priority issue (TXT-10);
 * 7. caps: the 15 most severe per unit (LLM-11).
 *
 * The background runs it on every answer, cached or new, so a settings change
 * applies to cached answers for free. Pure, no DOM.
 */

/** An issue as the model gave it, for one unit (its paragraph is known). */
export type RawIssue = Omit<Issue, 'paragraph_id'>;

/** Words of Nib's own context kept on each side of an issue. */
export const CONTEXT_WORDS = 3;
const CONTEXT_SCAN = 120;
export const MAX_REPLACEMENTS = 3;
/** The prompt asks for 12 words; a longer explanation is cut, never dropped. */
export const MAX_EXPLANATION_WORDS = 20;

/** Up to `n` words right before `at`, with the spaces between them. */
export function wordsBefore(text: string, at: number, n = CONTEXT_WORDS): string {
  const slice = text.slice(Math.max(0, at - CONTEXT_SCAN), at);
  return new RegExp(`(?:\\S+\\s*){0,${n}}$`, 'u').exec(slice)?.[0] ?? '';
}

/** Up to `n` words right after `at`, with the spaces between them. */
export function wordsAfter(text: string, at: number, n = CONTEXT_WORDS): string {
  const slice = text.slice(at, at + CONTEXT_SCAN);
  return new RegExp(`^(?:\\s*\\S+){0,${n}}`, 'u').exec(slice)?.[0] ?? '';
}

/**
 * The dismiss key (task 3.10): a hash of the words around the issue, the
 * text it is about and the fix. The same suggestion in the same place gets
 * the same key wherever the paragraph moves; never any text (PLAN 3.10).
 */
export function issueKey(
  contextBefore: string,
  original: string,
  contextAfter: string,
  replacement: string,
): string {
  return `i${hashText(
    JSON.stringify([contextBefore.trim(), original, contextAfter.trim(), replacement]),
  )}`;
}

// ---------------------------------------------------------------------------
// Fixes
// ---------------------------------------------------------------------------

const CURLY = /[‘’“”]/;
const STRAIGHT = /['"]/;

/** Curly quotes to straight ones. */
function straighten(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
}

/** Straight quotes to curly ones: an opening quote after a space or bracket, a closing one otherwise. */
function curl(text: string, before: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    const prev = i === 0 ? before.slice(-1) : (text[i - 1] as string);
    const opening = prev === '' || /[\s([{—–-]/.test(prev);
    if (ch === "'") out += opening ? '‘' : '’';
    else if (ch === '"') out += opening ? '“' : '”';
    else out += ch;
  }
  return out;
}

/**
 * TXT-05: a fix uses the quote style the text already uses, unless the
 * issue is about the quotes themselves (the fix differs from the original
 * only in its quotes). Text with no quotes, or both styles, keeps the fix.
 */
export function matchQuoteStyle(
  replacement: string,
  original: string,
  text: string,
  start: number,
  end: number,
): string {
  if (straighten(replacement) === straighten(original)) return replacement;
  const rest = text.slice(0, start) + text.slice(end);
  const curly = CURLY.test(rest);
  const straight = STRAIGHT.test(rest);
  if (curly === straight) return replacement;
  return curly ? curl(straighten(replacement), text.slice(0, start)) : straighten(replacement);
}

/** TXT-09: the same text, once runs of whitespace count as one space. */
function sameBesidesSpacing(a: string, b: string): boolean {
  const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim();
  return squeeze(a) === squeeze(b);
}

/** At most MAX_REPLACEMENTS distinct fixes, none equal to the original (TXT-09). */
function tidyReplacements(raw: RawIssue, text: string, start: number, end: number): string[] {
  const original = text.slice(start, end);
  const out: string[] = [];
  for (const candidate of raw.replacements) {
    const fix = matchQuoteStyle(candidate, original, text, start, end);
    if (sameBesidesSpacing(fix, original) || out.includes(fix)) continue;
    out.push(fix);
    if (out.length === MAX_REPLACEMENTS) break;
  }
  return out;
}

function tidyExplanation(text: string): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  if (words.length <= MAX_EXPLANATION_WORDS) return words.join(' ');
  return `${words.slice(0, MAX_EXPLANATION_WORDS).join(' ')}…`;
}

// ---------------------------------------------------------------------------
// Dictionary
// ---------------------------------------------------------------------------

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

function words(text: string): string[] {
  return text.match(WORD) ?? [];
}

/** The dictionary, lower-cased, split into single words and phrases. */
export interface Dictionary {
  words: ReadonlySet<string>;
  phrases: readonly string[];
}

export function toDictionary(entries: readonly string[]): Dictionary {
  const single = new Set<string>();
  const phrases: string[] = [];
  for (const entry of entries) {
    const lower = entry.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!lower) continue;
    if (lower.includes(' ')) phrases.push(lower);
    else single.add(lower);
  }
  return { words: single, phrases };
}

/**
 * LLM-03: the issue would change a dictionary word or phrase. Only the words
 * the fix changes count: "teh Kubernetes" → "the Kubernetes" is still shown.
 */
export function touchesDictionary(original: string, fix: string, dictionary: Dictionary): boolean {
  if (dictionary.words.size === 0 && dictionary.phrases.length === 0) return false;
  const kept = new Set(words(fix));
  for (const word of words(original)) {
    if (!kept.has(word) && dictionary.words.has(word.toLowerCase())) return true;
  }
  // A phrase counts when the fix loses it as written, its capitals included.
  const lowerOriginal = original.toLowerCase();
  return dictionary.phrases.some((phrase) => {
    const at = lowerOriginal.indexOf(phrase);
    return at >= 0 && !fix.includes(original.slice(at, at + phrase.length));
  });
}

// ---------------------------------------------------------------------------
// Priority
// ---------------------------------------------------------------------------

const CORRECTNESS: ReadonlySet<Category> = new Set(['spelling', 'grammar', 'punctuation']);
const CATEGORY_RANK: Readonly<Record<Category, number>> = {
  spelling: 0,
  grammar: 1,
  punctuation: 2,
  word_choice: 3,
  clarity: 4,
  tone: 5,
};

export function isCorrectness(category: Category): boolean {
  return CORRECTNESS.has(category);
}

/**
 * Which of an engine's issues a check keeps (LTE-16): in hybrid, LanguageTool's
 * spelling, grammar and punctuation and Claude's word choice, clarity and
 * tone. The background and the eval both use it.
 */
export function keepsCategory(
  engine: Settings['engine']['check'],
  source: 'claude' | 'languagetool',
  category: Category,
): boolean {
  if (engine !== 'hybrid') return true;
  return source === 'languagetool' ? isCorrectness(category) : !isCorrectness(category);
}

/** TXT-10, LLM-11: correctness first, then high confidence, then category, then the shorter span, then the earlier. */
export function byPriority(a: LiveIssue, b: LiveIssue): number {
  return (
    Number(!isCorrectness(a.category)) - Number(!isCorrectness(b.category)) ||
    Number(a.confidence !== 'high') - Number(b.confidence !== 'high') ||
    CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category] ||
    a.end - a.start - (b.end - b.start) ||
    a.start - b.start
  );
}

function overlaps(a: LiveIssue, b: LiveIssue): boolean {
  return a.start < b.end && b.start < a.end;
}

// ---------------------------------------------------------------------------
// The pipeline
// ---------------------------------------------------------------------------

export const DROP_REASONS = [
  'not-found',
  'no-fix',
  'masked',
  'dictionary',
  'dismissed',
  'category',
  'confidence',
  'overlap',
  'cap',
] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export interface PipelineOptions {
  categories: Settings['categories'];
  minConfidence: Settings['minConfidence'];
  dictionary: Dictionary;
  /** USR-02: a dismissed issue's key (task 3.10). */
  isDismissed?: (key: string) => boolean;
  maxIssues?: number;
}

export interface PipelineResult {
  issues: LiveIssue[];
  /** How many issues each step dropped: numbers for the diagnostics, never text. */
  dropped: Partial<Record<DropReason, number>>;
}

/** All issues allowed: for tests and callers that filter later. */
export const NO_FILTER: PipelineOptions = {
  categories: {
    spelling: true,
    grammar: true,
    punctuation: true,
    word_choice: true,
    clarity: true,
    tone: true,
  },
  minConfidence: 'medium',
  dictionary: toDictionary([]),
};

export function runPipeline(
  raw: readonly RawIssue[],
  text: string,
  options: PipelineOptions,
): PipelineResult {
  const dropped: Partial<Record<DropReason, number>> = {};
  const drop = (reason: DropReason) => {
    dropped[reason] = (dropped[reason] ?? 0) + 1;
  };
  let masks: ReturnType<typeof maskSpans> | null = null;
  const kept: LiveIssue[] = [];

  for (const issue of raw) {
    // 1. Anchor.
    const found = anchor(text, {
      original: issue.original,
      before: issue.context_before,
      after: issue.context_after,
    });
    if (!found.ok) {
      drop('not-found');
      continue;
    }
    const { start, end } = found.match;
    const original = text.slice(start, end);
    // 2. Fixes.
    const replacements = tidyReplacements(issue, text, start, end);
    const best = replacements[0];
    if (best === undefined) {
      drop('no-fix');
      continue;
    }
    // 3. Masks (computed once, only when an issue got this far).
    masks ??= maskSpans(text);
    if (touchesMask(masks, start, end)) {
      drop('masked');
      continue;
    }
    // 4. Dictionary and dismissed issues.
    if (touchesDictionary(original, best, options.dictionary)) {
      drop('dictionary');
      continue;
    }
    const contextBefore = wordsBefore(text, start);
    const contextAfter = wordsAfter(text, end);
    const key = issueKey(contextBefore, original, contextAfter, best);
    if (options.isDismissed?.(key)) {
      drop('dismissed');
      continue;
    }
    // 5. Categories and confidence.
    if (!options.categories[issue.category]) {
      drop('category');
      continue;
    }
    if (options.minConfidence === 'high' && issue.confidence !== 'high') {
      drop('confidence');
      continue;
    }
    kept.push({
      start,
      end,
      original,
      replacements,
      category: issue.category,
      explanation: tidyExplanation(issue.explanation),
      confidence: issue.confidence,
      contextBefore,
      contextAfter,
      key,
    });
  }

  // 6. Overlaps, then 7. caps: the most important first.
  const max = options.maxIssues ?? MAX_ISSUES_PER_PARAGRAPH;
  const accepted: LiveIssue[] = [];
  for (const issue of kept.sort(byPriority)) {
    if (accepted.some((other) => overlaps(other, issue))) drop('overlap');
    else if (accepted.length >= max) drop('cap');
    else accepted.push(issue);
  }
  return { issues: accepted.sort((a, b) => a.start - b.start), dropped };
}

/** Anchor and key the issues, with no filters (tests, tools). */
export function toLiveIssues(raw: readonly RawIssue[], text: string): LiveIssue[] {
  return runPipeline(raw, text, NO_FILTER).issues;
}
