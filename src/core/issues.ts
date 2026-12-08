import type { Issue, LiveIssue } from '../shared/messages';
import { anchor } from './anchor';
import { hashText } from './hash';

/**
 * The issue pipeline (docs/PLAN.md section 3.3, step 6; tasks 3.3 and 3.4).
 * It turns the model's raw issues for one unit of text into the issues a
 * content script draws: each found in the text (anchor), with Nib's own
 * context around it and a dismiss key. Pure, no DOM.
 */

/** An issue as the model gave it, for one unit (its paragraph is known). */
export type RawIssue = Omit<Issue, 'paragraph_id'>;

/** Words of Nib's own context kept on each side of an issue. */
export const CONTEXT_WORDS = 3;
const CONTEXT_SCAN = 120;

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

/** Find each raw issue in `text` and give it offsets, context and a key. Unanchored issues are dropped (TXT-07, TXT-08). */
export function toLiveIssues(raw: readonly RawIssue[], text: string): LiveIssue[] {
  const out: LiveIssue[] = [];
  for (const issue of raw) {
    const found = anchor(text, {
      original: issue.original,
      before: issue.context_before,
      after: issue.context_after,
    });
    if (!found.ok) continue;
    const { start, end } = found.match;
    const replacement = issue.replacements[0];
    if (replacement === undefined) continue;
    const original = text.slice(start, end);
    const contextBefore = wordsBefore(text, start);
    const contextAfter = wordsAfter(text, end);
    out.push({
      start,
      end,
      original,
      replacements: issue.replacements,
      category: issue.category,
      explanation: issue.explanation,
      confidence: issue.confidence,
      contextBefore,
      contextAfter,
      key: issueKey(contextBefore, original, contextAfter, replacement),
    });
  }
  return out;
}
