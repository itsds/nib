import { z } from '../shared/zod';
import {
  type RawIssue,
  MAX_EXPLANATION_WORDS,
  isCorrectness,
  wordsAfter,
  wordsBefore,
} from '../core/issues';
import { LT_TIMEOUT_MS } from '../shared/constants';
import { LANGUAGETOOL_MODEL, isLocalServer } from '../shared/engine-settings';
import { type ErrorCode, NibError } from '../shared/errors';
import type { Issue, Usage } from '../shared/messages';
import type { Category, Dialect, Formality } from '../shared/settings';
import type { CheckResult, CheckServer, ServerCheckRequest, ServerTestResult } from './engine';

/**
 * The LanguageTool engine (docs/PLAN.md Phase 6c, task 6c.2). It runs only in
 * the background service worker, like ClaudeEngine: content scripts never
 * learn the server's address and make no requests (PLAN 3.10).
 *
 * One `POST /v2/check` per unit of text, all of a batch at once. Each match
 * becomes an issue in the shape Claude gives (exact original, a few words of
 * context, fixes, a category, a confidence), so the same issue pipeline
 * (core/issues.ts) anchors it and applies the dictionary, dismissals,
 * categories and caps.
 *
 * Nothing LanguageTool checked is logged or stored: errors carry only a code.
 */

/** Bump when the mapping changes: it is part of the cache key, so old answers aren't reused. */
export const LT_MAPPING_VERSION = 'lt2';

/**
 * LanguageTool's check API, after the server's base address. Written out
 * whole so `npm run verify:build` can tell that only the background bundle
 * holds it (PLAN 3.10 rule 11).
 */
export const CHECK_PATH = '/v2/check';

/** At most this many of LanguageTool's fixes are kept; the pipeline keeps 3 once duplicates go. */
const MAX_FIXES = 5;

/**
 * Rules Nib never shows (LTE-12):
 * - spacing alone: a fix that only changes spaces is dropped anyway (TXT-09);
 * - typographic quotes: Nib keeps the quote style you use (TXT-05);
 * - a missing full stop at the end of a paragraph: Nib checks while you are
 *   still writing it.
 */
export const DISABLED_RULES = [
  'WHITESPACE_RULE',
  'CONSECUTIVE_SPACES',
  'EN_QUOTES',
  'PUNCTUATION_PARAGRAPH_END',
] as const;

/**
 * Casual (a chat, LTE-12): only clear spelling, grammar and punctuation, as
 * Claude's casual prompt asks. A lowercase first letter, a lowercase "i",
 * style, redundancy and typography are fine in a chat.
 */
export const CASUAL_DISABLED_CATEGORIES = [
  'CASING',
  'TYPOGRAPHY',
  'STYLE',
  'REDUNDANCY',
  'PLAIN_ENGLISH',
  'REPETITIONS_STYLE',
] as const;
export const CASUAL_DISABLED_RULES = ['I_LOWERCASE'] as const;

/**
 * British English's Oxford spelling hints ("organisation" → "organization"):
 * both spellings are correct, so they are never shown.
 */
export const DISABLED_CATEGORIES = ['BRE_STYLE_OXFORD_SPELLING'] as const;

/** LTE-11: LanguageTool has no Indian English; British spelling is the closest. */
export function languageFor(dialect: Dialect): string {
  return dialect === 'en-IN' ? 'en-GB' : dialect;
}

/** The form fields of one check. Your text is the only text sent. */
export function checkBody(text: string, dialect: Dialect, formality: Formality): URLSearchParams {
  const body = new URLSearchParams();
  body.set('text', text);
  body.set('language', languageFor(dialect));
  // Formal: LanguageTool's picky level adds its stricter rules (LTE-12).
  body.set('level', formality === 'formal' ? 'picky' : 'default');
  const rules: string[] = [...DISABLED_RULES];
  const categories: string[] = [...DISABLED_CATEGORIES];
  if (formality === 'casual') {
    rules.push(...CASUAL_DISABLED_RULES);
    categories.push(...CASUAL_DISABLED_CATEGORIES);
  }
  body.set('disabledRules', rules.join(','));
  body.set('disabledCategories', categories.join(','));
  return body;
}

// ---------------------------------------------------------------------------
// The reply
// ---------------------------------------------------------------------------

/**
 * The parts of a LanguageTool reply (API version 1) that Nib reads. Other
 * fields are ignored. `software.name` proves it is LanguageTool (LTE-04).
 */
const matchSchema = z.object({
  message: z.string(),
  shortMessage: z.string().optional(),
  replacements: z.array(z.object({ value: z.string() })),
  offset: z.number().int().nonnegative(),
  length: z.number().int().nonnegative(),
  rule: z.object({
    id: z.string(),
    issueType: z.string().optional(),
    category: z.object({ id: z.string() }),
    tags: z.array(z.string()).optional(),
  }),
  type: z.object({ typeName: z.string() }).optional(),
});
export type LanguageToolMatch = z.infer<typeof matchSchema>;

export const languageToolReplySchema = z.object({
  software: z.object({ name: z.literal('LanguageTool'), version: z.string() }),
  language: z.object({
    code: z.string(),
    detectedLanguage: z.object({ code: z.string(), confidence: z.number() }).optional(),
  }),
  matches: z.array(matchSchema),
});
export type LanguageToolReply = z.infer<typeof languageToolReplySchema>;

/** A reply, validated, or null: anything else is LT_BAD_RESPONSE (LTE-04). */
export function parseReply(json: unknown): LanguageToolReply | null {
  const parsed = languageToolReplySchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------
// Mapping a match to an issue (LTE-10)
// ---------------------------------------------------------------------------

const BY_CATEGORY: Readonly<Record<string, Category>> = {
  TYPOS: 'spelling',
  CASING: 'spelling',
  COMPOUNDING: 'spelling',
  GRAMMAR: 'grammar',
  MISC: 'grammar',
  PUNCTUATION: 'punctuation',
  TYPOGRAPHY: 'punctuation',
  CONFUSED_WORDS: 'word_choice',
  COLLOCATIONS: 'word_choice',
  NONSTANDARD_PHRASES: 'word_choice',
  REDUNDANCY: 'clarity',
  STYLE: 'clarity',
  PLAIN_ENGLISH: 'clarity',
  REPETITIONS_STYLE: 'clarity',
  SEMANTICS: 'clarity',
};

const BY_ISSUE_TYPE: Readonly<Record<string, Category>> = {
  misspelling: 'spelling',
  grammar: 'grammar',
  duplication: 'grammar',
  typographical: 'punctuation',
  whitespace: 'punctuation',
};

/** LanguageTool's category, then its issue type; wording that doesn't suit the register is tone. */
export function categoryOf(match: LanguageToolMatch): Category {
  const issueType = match.rule.issueType ?? '';
  if (issueType === 'register') return 'tone';
  return BY_CATEGORY[match.rule.category.id] ?? BY_ISSUE_TYPE[issueType] ?? 'clarity';
}

/**
 * High only for a plain correctness error. Picky rules (formal), hints and
 * "consider…" suggestions are medium, so "High confidence only" hides them.
 */
export function confidenceOf(match: LanguageToolMatch, category: Category): Issue['confidence'] {
  const issueType = match.rule.issueType ?? '';
  const sure =
    isCorrectness(category) &&
    !(match.rule.tags ?? []).includes('picky') &&
    match.type?.typeName !== 'Hint' &&
    issueType !== 'uncategorized' &&
    issueType !== 'style';
  return sure ? 'high' : 'medium';
}

/** A word LanguageTool's speller doesn't know (not a grammar or style rule). */
export function isUnknownWord(match: LanguageToolMatch): boolean {
  return match.type?.typeName === 'UnknownWord' || match.rule.id.startsWith('MORFOLOGIK_RULE');
}

const SENTENCE_START = /(?:^|[.!?…]["'”’)\]]*\s|\n|:\s*["'“‘])\s*["'“‘([]*$/u;

/** LTE-24: a title's period ends no sentence: "Dr. Oyelaran" is a name inside one. */
const AFTER_TITLE = /(?:^|[^\p{L}])(?:Dr|Mr|Mrs|Ms|Mx|Prof|Rev|Capt|Lt|Sgt)\.\s+$/u;

/**
 * At the start of the text, a line, a sentence or a quotation after a colon
 * (after any opening quotes or brackets).
 */
export function atSentenceStart(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - 40), at);
  return SENTENCE_START.test(before) && !AFTER_TITLE.test(before);
}

/**
 * LTE-13: an unknown word that is probably a name, a brand or an acronym:
 * capitalised inside a sentence, all caps, or with capitals or digits inside
 * it (KubeCon, GPT4). Claude never flags these (LLM-03, TXT-21).
 */
export function looksLikeName(text: string, at: number, original: string): boolean {
  const word = original.trim();
  if (/\p{N}/u.test(word)) return true;
  if (/.\p{Lu}/u.test(word)) return true;
  return /^\p{Lu}/u.test(word) && !atSentenceStart(text, at);
}

const WORD = /[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu;

function countWords(text: string): number {
  return text.match(WORD)?.length ?? 0;
}

/**
 * LTE-14, TXT-15: the text isn't English, or is romanised non-English such
 * as Hinglish. LanguageTool's language detection alone can't tell: it calls
 * short English chat Polish or Slovak. Most of the words being unknown to its
 * English speller can, and a quarter of them is enough when detection
 * agrees. Names don't count as unknown words.
 */
export function looksForeign(
  reply: LanguageToolReply,
  text: string,
  unknownWords: number,
): boolean {
  const words = countWords(text);
  if (words < 3) return false;
  const share = unknownWords / words;
  const detected = reply.language.detectedLanguage?.code ?? 'en';
  return share >= 0.5 || (!detected.startsWith('en') && share >= 0.25);
}

/** LanguageTool marks the fixes it quotes in a message; Nib shows them in quotes. */
export function explanationOf(match: LanguageToolMatch): string {
  const clean = (text: string) =>
    text
      .replace(/<suggestion>(.*?)<\/suggestion>/gu, '“$1”')
      .replace(/\s+/g, ' ')
      .trim();
  const message = clean(match.message);
  const short = clean(match.shortMessage ?? '');
  if (short && message.split(' ').length > MAX_EXPLANATION_WORDS) return short;
  return message || short;
}

const WORD_BEFORE = /[\p{L}\p{M}\p{N}'’-]*[^\s\p{L}\p{M}\p{N}]*$/u;
const WORD_AFTER = /^[^\s\p{L}\p{M}\p{N}]*[\p{L}\p{M}\p{N}'’-]*/u;

/**
 * A fix that adds or removes a space at its edge (" ," → ",", "This" →
 * " This") takes in the word next to it, so the card shows "Hello ," →
 * "Hello," and the fix isn't mistaken for a change in spacing alone (TXT-09).
 */
export function widen(
  text: string,
  start: number,
  end: number,
  fixes: readonly string[],
): { start: number; end: number; fixes: string[] } {
  const original = text.slice(start, end);
  let out = [...fixes];
  let from = start;
  let to = end;
  const leading = /^\s/u.test(original) || out.some((fix) => /^\s/u.test(fix));
  if (leading) {
    const before = WORD_BEFORE.exec(text.slice(Math.max(0, start - 40), start))?.[0] ?? '';
    from -= before.length;
    out = out.map((fix) => before + fix);
  }
  // " ," → ", " is already clear as "Hello ," → "Hello, ": the word after stays out.
  if (/\s$/u.test(original) || (!leading && out.some((fix) => /\s$/u.test(fix)))) {
    const after = WORD_AFTER.exec(text.slice(end, end + 40))?.[0] ?? '';
    to += after.length;
    out = out.map((fix) => fix + after);
  }
  return { start: from, end: to, fixes: out };
}

/**
 * LTE-22: a fix that changes only letter case ("omg" → "OMG", "mondays" →
 * "Mondays"). LanguageTool's spell checker offers these too, so on a casual
 * site, where its casing rules are off (LTE-12), they go as well.
 */
export function onlyCase(original: string, fix: string | undefined): boolean {
  return (
    fix !== undefined &&
    fix !== original &&
    fix.toLocaleLowerCase('en') === original.toLocaleLowerCase('en')
  );
}

/**
 * LTE-23: a fix that only adds or removes accents ("cafe" → "café",
 * "Reykjavik" → "Reykjavík"): both spellings are English, so it goes.
 */
export function onlyAccents(original: string, fix: string | undefined): boolean {
  const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');
  return fix !== undefined && fix !== original && bare(fix) === bare(original);
}

export interface Unit {
  text: string;
  /** The text before a part of a long paragraph, sent with it (LTE-15). */
  contextBefore?: string | undefined;
}

/**
 * One unit's matches as issues. Offsets are UTF-16 code units, as JavaScript
 * counts them (LTE-10): LanguageTool runs on Java, whose strings count the
 * same way, so emoji and combining marks need no conversion.
 */
export function mapMatches(
  reply: LanguageToolReply,
  unit: Unit,
  formality: Formality = 'neutral',
): RawIssue[] {
  const before = unit.contextBefore ?? '';
  const full = before + unit.text;
  const issues: RawIssue[] = [];
  let unknownWords = 0;
  for (const match of reply.matches) {
    // LTE-15: a match inside (or across) the text before a part isn't this part's.
    const start = match.offset - before.length;
    const end = start + match.length;
    if (start < 0 || end > unit.text.length || end <= start) continue;
    const original = unit.text.slice(start, end);
    const category = categoryOf(match);
    if (isUnknownWord(match)) {
      if (looksLikeName(full, match.offset, original)) continue;
      unknownWords += countWords(original);
    }
    const first = match.replacements[0]?.value;
    if (onlyAccents(original, first)) continue;
    if (formality === 'casual' && onlyCase(original, first)) continue;
    const fixes = match.replacements.slice(0, MAX_FIXES).map((r) => r.value);
    const span = widen(unit.text, start, end, fixes);
    issues.push({
      original: unit.text.slice(span.start, span.end),
      replacements: span.fixes,
      context_before: wordsBefore(unit.text, span.start),
      context_after: wordsAfter(unit.text, span.end),
      category,
      explanation: explanationOf(match),
      confidence: confidenceOf(match, category),
    });
  }
  return looksForeign(reply, unit.text, unknownWords) ? [] : issues;
}

// ---------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------

/** An HTTP status from the server as a Nib code (LTE-03, LTE-06). */
export function statusCode(status: number): ErrorCode {
  if (status === 404 || status === 405) return 'LT_BAD_URL';
  if (status === 429) return 'RATE_LIMITED';
  return 'LT_SERVER_ERROR';
}

/** The sentence Test connection sends: fixed, never your text. */
export const TEST_TEXT = 'Nib is checking that this server works.';

export interface LanguageToolEngineOptions {
  /** Injected in unit tests so no request leaves the machine. */
  fetch?: typeof fetch;
  isOnline?: () => boolean;
  now?: () => number;
  timeoutMs?: number;
}

const ZERO = (): Usage => ({ inTokens: 0, outTokens: 0, model: LANGUAGETOOL_MODEL });

export class LanguageToolEngine implements CheckServer {
  readonly kind = 'languagetool';
  readonly #fetch: typeof fetch;
  readonly #isOnline: () => boolean;
  readonly #now: () => number;
  readonly #timeoutMs: number;

  constructor(options: LanguageToolEngineOptions = {}) {
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#isOnline = options.isOnline ?? (() => globalThis.navigator?.onLine ?? true);
    this.#now = options.now ?? (() => performance.now());
    this.#timeoutMs = options.timeoutMs ?? LT_TIMEOUT_MS;
  }

  async test(serverUrl: string, signal?: AbortSignal): Promise<ServerTestResult> {
    const started = this.#now();
    try {
      const reply = await this.#check(serverUrl, checkBody(TEST_TEXT, 'en-US', 'neutral'), signal);
      return {
        ok: true,
        latencyMs: Math.max(0, Math.round(this.#now() - started)),
        version: reply.software.version,
      };
    } catch (error) {
      return { ok: false, code: error instanceof NibError ? error.code : 'UNKNOWN' };
    }
  }

  async check({
    serverUrl,
    dialect,
    formality,
    paragraphs,
    signal,
  }: ServerCheckRequest): Promise<CheckResult> {
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const all = signal ? AbortSignal.any([signal, timeout]) : timeout;
    // One request per unit, all at once: a server on your computer answers
    // each in a fraction of a second, and each unit's language is judged
    // on its own (LTE-14). One failure fails the check.
    const replies = await Promise.all(
      paragraphs.map((unit) =>
        this.#check(
          serverUrl,
          checkBody((unit.contextBefore ?? '') + unit.text, dialect, formality),
          signal,
          { all, timeout },
        ),
      ),
    );
    const issues: Issue[] = [];
    replies.forEach((reply, index) => {
      const unit = paragraphs[index];
      if (!unit) return;
      for (const issue of mapMatches(reply, unit, formality)) {
        issues.push({ ...issue, paragraph_id: unit.id });
      }
    });
    const usage = ZERO();
    return { issues, usage, billed: [usage], outcome: 'ok' };
  }

  async #check(
    serverUrl: string,
    body: URLSearchParams,
    signal: AbortSignal | undefined,
    shared?: { all: AbortSignal; timeout: AbortSignal },
  ): Promise<LanguageToolReply> {
    const timeout = shared?.timeout ?? AbortSignal.timeout(this.#timeoutMs);
    const all = shared?.all ?? (signal ? AbortSignal.any([signal, timeout]) : timeout);
    const failure = (): ErrorCode => {
      if (signal?.aborted) return 'ABORTED';
      if (timeout.aborted) return 'LT_TIMEOUT';
      // A server on another computer can't be reached offline (LTE-18).
      if (!this.#isOnline() && !isLocalServer(serverUrl)) return 'OFFLINE';
      return 'LT_UNREACHABLE';
    };
    let response: Response;
    try {
      response = await this.#fetch(`${serverUrl}${CHECK_PATH}`, {
        method: 'POST',
        body,
        headers: { Accept: 'application/json' },
        signal: all,
        // A redirect could take your text to another address: never follow one.
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new NibError(failure());
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new NibError('LT_BAD_URL');
    }
    if (!response.ok) throw new NibError(statusCode(response.status));
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      if (signal?.aborted || timeout.aborted) throw new NibError(failure());
      throw new NibError('LT_BAD_RESPONSE');
    }
    const reply = parseReply(json);
    if (!reply) throw new NibError('LT_BAD_RESPONSE');
    return reply;
  }
}
