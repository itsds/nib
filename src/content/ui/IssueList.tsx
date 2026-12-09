import type { Category } from '../../shared/settings';
import { type BadgeState, badgeLabel } from '../live/badge-state';
import { type Kind, colorOf } from '../live/style';
import { CATEGORY_LABELS } from './Card';
import { trusted } from './events';

/**
 * The field's suggestions at the top of the panel the Badge opens (docs/
 * PLAN.md task 3.9): what the Badge says, each issue as text, and Fix all
 * for the clear correctness fixes (LLM-06, TIM-08). Choosing an issue opens
 * its card.
 */

export interface PanelIssue {
  id: string;
  original: string;
  fix: string;
  explanation: string;
  category: Category;
  kind: Kind;
}

export interface PanelIssues {
  state: BadgeState;
  issues: readonly PanelIssue[];
  /** How many Fix all would apply. */
  fixable: number;
  fixAll: () => void;
  open: (id: string) => void;
}

/** What a screen reader says for an issue: one sentence, not "has → have". */
export function spoken(issue: Pick<PanelIssue, 'category' | 'original' | 'fix'>): string {
  const change = issue.fix ? `change to ${issue.fix}` : 'remove it';
  return `${CATEGORY_LABELS[issue.category]}: ${issue.original}, ${change}.`;
}

/** A long document lists this many; the rest are counted. */
export const MAX_LISTED = 50;

export function IssueList({ state, issues, fixable, fixAll, open }: PanelIssues) {
  const listed = issues.slice(0, MAX_LISTED);
  return (
    <section
      class="issues"
      aria-label="Suggestions"
      data-testid="nib-issues"
      data-state={state.kind}
    >
      <div class="issues-head">
        <span class="issues-summary">{badgeLabel(state)}</span>
        {fixable > 0 && (
          <button
            type="button"
            class="secondary"
            data-testid="nib-fix-all"
            title="Apply the clear spelling, grammar and punctuation fixes"
            onClick={trusted(fixAll)}
          >
            Fix all ({fixable})
          </button>
        )}
      </div>
      {listed.length > 0 && (
        <ul class="issues-list">
          {listed.map((issue) => (
            <li key={issue.id}>
              {/* Named by its content, so the name holds the words you see
                  (WCAG 2.5.3, task 5.4): "Grammar: has, change to have. Use…". */}
              <button
                type="button"
                class="issue"
                data-testid="nib-issue"
                onClick={trusted(() => open(issue.id))}
              >
                <span
                  class="issue-dot"
                  aria-hidden="true"
                  style={{ background: colorOf(issue.kind, 'light') }}
                />
                <span class="sr-only">{spoken(issue)}</span>
                <span class="issue-text" aria-hidden="true">
                  <del>{issue.original}</del> → <ins>{issue.fix || '(remove)'}</ins>
                </span>
                {issue.explanation && <span class="issue-reason">{issue.explanation}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {issues.length > listed.length && (
        <p class="issues-more">and {issues.length - listed.length} more in the text</p>
      )}
    </section>
  );
}
