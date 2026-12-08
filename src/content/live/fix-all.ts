import { isCorrectness } from '../../core/issues';
import type { LiveIssue } from '../../shared/messages';
import type { LiveField, PlacedIssue } from './field';

/**
 * Fix all (docs/PLAN.md task 3.9): only clear correctness fixes, spelling,
 * grammar and punctuation with high confidence, never style or a fix that
 * could change the meaning (LLM-06). They are applied from the last to the
 * first, each verified on its own; one whose text changed is skipped, and
 * the result says how many went in, "Applied 5 of 6" (TIM-08).
 */

export function fixable(issue: Pick<LiveIssue, 'category' | 'confidence'>): boolean {
  return isCorrectness(issue.category) && issue.confidence === 'high';
}

export interface FixAllResult {
  applied: number;
  total: number;
}

/** The issues Fix all would apply, as shown now: from the end backwards. */
export function fixAllTargets(issues: readonly PlacedIssue[]): PlacedIssue[] {
  return issues.filter(fixable).sort((a, b) => b.start - a.start);
}

/** Apply `targets` (from fixAllTargets) one at a time. */
export async function fixAll(
  live: LiveField,
  targets: readonly PlacedIssue[],
): Promise<FixAllResult> {
  let applied = 0;
  for (const issue of targets) {
    let status: string;
    try {
      status = (await live.accept(issue.id)).status;
    } catch {
      status = 'failed';
    }
    if (status === 'applied') applied += 1;
    // The field left the page: the rest can't go in either.
    if (status === 'gone') break;
  }
  return { applied, total: targets.length };
}

export function fixAllMessage({ applied, total }: FixAllResult): string {
  return `Applied ${applied} of ${total}`;
}
