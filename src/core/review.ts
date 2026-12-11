import type { RewriteMode } from '../shared/messages';
import { compareFacts } from './facts';

/**
 * Review of a finished rewrite before you apply it (docs/PLAN.md section 3.4,
 * step 5, and section 3.7): clean-up, then the facts, length and code checks.
 * Pure functions: the panel calls them on the text it received.
 */
export type RewriteWarning =
  /** RWR-05: numbers, dates, money, links, emails or @mentions missing or changed. */
  | { kind: 'facts'; missing: string[]; added: string[] }
  /** RWR-06: much shorter or longer than the input. */
  | { kind: 'length'; direction: 'short' | 'long' }
  /** RWR-08: a code block didn't come back verbatim. */
  | { kind: 'code' }
  /** RWR-13: the output was cut off. */
  | { kind: 'incomplete' };

export interface ReviewedRewrite {
  /** The text to apply, after clean-up. */
  text: string;
  /** The model's output as it arrived ("Show raw", RWR-07). */
  raw: string;
  /** A preface, wrapping quotes or code fences were removed. */
  cleaned: boolean;
  warnings: RewriteWarning[];
}

export interface ReviewInput {
  source: string;
  raw: string;
  mode: RewriteMode;
  stopReason: string | null;
}

/** RWR-06: below 30% or above 300% of your text's length is suspicious. */
export const LENGTH_SHORT = 0.3;
export const LENGTH_LONG = 3;
/** Shorter texts change length a lot for good reasons ("thx" → "Thank you!"). */
export const LENGTH_MIN_SOURCE = 20;

/**
 * A first line that talks about the rewrite instead of being part of it:
 * "Here's a more polished version:", "Sure! Here you go:". It must start like
 * an assistant's reply, and either mention the rewrite or say nothing else.
 */
const HELPER = /^(?:sure|certainly|of course|absolutely|okay|ok|here|below)\b/i;
const ABOUT_REWRITE =
  /\b(?:version|rewrite|rewritten|revised|polished|improved|edited|corrected|proofread|cleaned[- ]up)\b/i;
const ONLY_HELPER =
  /^(?:(?:sure|certainly|of course|absolutely|okay|ok)[!,.]?\s*)?(?:here you go|here it is)?[!.:]?$/i;
const PREFACE_MAX = 160;

function isPreface(line: string): boolean {
  return HELPER.test(line) && (ABOUT_REWRITE.test(line) || ONLY_HELPER.test(line));
}

const QUOTES: readonly (readonly [string, string])[] = [
  ['"', '"'],
  ['“', '”'],
  ["'", "'"],
  ['‘', '’'],
];

/** Remove a "Here's…:" first line, if your text didn't start the same way. */
function stripPreface(source: string, text: string): string {
  const match = /^([^\n]*)\n+/.exec(text);
  if (!match) return text;
  const first = (match[1] ?? '').trim();
  const body = text.slice(match[0].length);
  if (!first || first.length > PREFACE_MAX || !body.trim() || !isPreface(first)) return text;
  // Your own text starts with a line like that: it's part of the message.
  if (isPreface(/^[^\n]*/.exec(source.trim())?.[0].trim() ?? '')) return text;
  // A preface ends with a colon or stands alone as its own paragraph.
  if (!first.endsWith(':') && !/^[^\n]*\n[ \t]*\n/.test(text)) return text;
  return body;
}

/** Remove code fences around the whole output, if your text wasn't one code block. */
function stripFences(source: string, text: string): string {
  if (source.trim().startsWith('```')) return text;
  const match = /^```[\w+-]*[ \t]*\n([\s\S]*?)\n```$/.exec(text);
  return match ? (match[1] ?? text) : text;
}

/** Remove quotes around the whole output, if your text wasn't quoted. */
function stripQuotes(source: string, text: string): string {
  for (const [open, close] of QUOTES) {
    if (text.length < 2 || !text.startsWith(open) || !text.endsWith(close)) continue;
    if (source.trim().startsWith(open)) return text;
    const inner = text.slice(open.length, text.length - close.length);
    if (inner.includes(open) || inner.includes(close)) return text;
    return inner;
  }
  return text;
}

/**
 * RWR-07: strip what the model wrapped around the rewrite. Also drops blank
 * lines and spaces at either end that your text didn't have.
 */
export function cleanRewrite(source: string, raw: string): { text: string; cleaned: boolean } {
  const trimmed = raw.trim();
  let text = trimmed;
  for (const step of [stripPreface, stripFences, stripQuotes]) text = step(source, text).trim();
  const cleaned = text !== trimmed;
  const lead = /^\s*/.exec(source)?.[0] ?? '';
  const trail = /\s*$/.exec(source)?.[0] ?? '';
  return { text: text ? `${lead}${text}${trail}` : '', cleaned };
}

/** RWR-06: a warning when the rewrite is far shorter or longer than your text. */
export function checkLength(
  source: string,
  output: string,
  mode: RewriteMode,
): 'short' | 'long' | null {
  // A custom instruction may ask for a summary or an expansion.
  if (mode === 'custom') return null;
  const before = source.trim().length;
  const after = output.trim().length;
  if (before < LENGTH_MIN_SOURCE) return null;
  if (after < before * LENGTH_SHORT) return 'short';
  if (after > before * LENGTH_LONG) return 'long';
  return null;
}

/** Fenced code blocks (their content) and inline code in `text`. */
export function codeParts(text: string): string[] {
  const parts: string[] = [];
  const rest = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_all, body: string) => {
    if (body.trim()) parts.push(body.replace(/\s+$/, ''));
    return ' ';
  });
  for (const match of rest.matchAll(/`([^`\n]+)`/g)) parts.push(match[0]);
  return parts;
}

/** RWR-08: every code block and inline code span came back exactly. */
export function codeKept(source: string, output: string): boolean {
  return codeParts(source).every((part) => output.includes(part));
}

export function reviewRewrite({ source, raw, mode, stopReason }: ReviewInput): ReviewedRewrite {
  const { text, cleaned } = cleanRewrite(source, raw);
  const warnings: RewriteWarning[] = [];
  if (stopReason === 'max_tokens') {
    // Cut off: the other checks would only repeat that it's short.
    warnings.push({ kind: 'incomplete' });
  } else if (text.trim()) {
    const facts = compareFacts(source, text);
    if (facts.missing.length > 0 || facts.added.length > 0)
      warnings.push({ kind: 'facts', ...facts });
    const length = checkLength(source, text, mode);
    if (length) warnings.push({ kind: 'length', direction: length });
  }
  if (text.trim() && !codeKept(source, text)) warnings.push({ kind: 'code' });
  return { text, raw, cleaned, warnings };
}

/** At most four values, then a count, so the warning stays short. */
function listOf(values: string[]): string {
  const shown = values.slice(0, 4).join(', ');
  return values.length > 4 ? `${shown} and ${values.length - 4} more` : shown;
}

/**
 * A warning in plain words: the panel's chips and the desktop helper's notice
 * (Phase 6b, DSK-18) say the same thing.
 */
export function warningWords(warning: RewriteWarning): string {
  switch (warning.kind) {
    case 'facts': {
      const parts: string[] = [];
      if (warning.missing.length) parts.push(`missing ${listOf(warning.missing)}`);
      if (warning.added.length) parts.push(`new ${listOf(warning.added)}`);
      return `Check the facts: ${parts.join('; ')}`;
    }
    case 'length':
      return warning.direction === 'short'
        ? 'Much shorter than your text'
        : 'Much longer than your text';
    case 'code':
      return 'A code block changed';
    case 'incomplete':
      return 'Incomplete: the answer was cut off';
  }
}
