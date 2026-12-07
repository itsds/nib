import type { RewriteMode } from '../shared/messages';

/**
 * Review of a finished rewrite before you apply it (docs/PLAN.md section 3.4,
 * step 5). Task 1.9 adds the facts, length and code checks and the clean-up.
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
  cleaned: boolean;
  warnings: RewriteWarning[];
}

export interface ReviewInput {
  source: string;
  raw: string;
  mode: RewriteMode;
  stopReason: string | null;
}

export function reviewRewrite({ raw, stopReason }: ReviewInput): ReviewedRewrite {
  const warnings: RewriteWarning[] = [];
  if (stopReason === 'max_tokens') warnings.push({ kind: 'incomplete' });
  return { text: raw, raw, cleaned: false, warnings };
}
