import type { OptionsSection } from '../../shared/constants';
import type { ErrorCode } from '../../shared/errors';
import type { Category } from '../../shared/settings';
import { type BadgeState, badgeLabel } from '../live/badge-state';
import { type Kind, colorOf } from '../live/style';
import { CATEGORY_LABELS } from './Card';
import { trusted } from './events';
import { Recovery } from './Recovery';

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
  /** Options at the setting that fixes the Badge's error or budget (task 5.5). */
  openOptions: (section: OptionsSection) => void;
}

export interface IssueListProps extends PanelIssues {
  /** False when the panel's rewrite error already offers the same way out. */
  recovery?: boolean;
}

/** The live error the Badge shows, as a rewrite error code. */
export function liveCode(state: BadgeState): ErrorCode | null {
  if (state.kind === 'error') return state.code;
  return state.kind === 'budget' ? 'BUDGET_EXCEEDED' : null;
}

/** What a screen reader says for an issue: one sentence, not "has → have". */
export function spoken(issue: Pick<PanelIssue, 'category' | 'original' | 'fix'>): string {
  const change = issue.fix ? `change to ${issue.fix}` : 'remove it';
  return `${CATEGORY_LABELS[issue.category]}: ${issue.original}, ${change}.`;
}

/** A long document lists this many; the rest are counted. */
export const MAX_LISTED = 50;

export function IssueList({
  state,
  issues,
  fixable,
  fixAll,
  open,
  openOptions,
  recovery = true,
}: IssueListProps) {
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
      {/* Live checks try again on their own: the way out is a setting, if any. */}
      {recovery && liveCode(state) && (
        <Recovery
          code={liveCode(state) ?? 'UNKNOWN'}
          canRetry={false}
          canOverride={false}
          openOptions={openOptions}
        />
      )}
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
