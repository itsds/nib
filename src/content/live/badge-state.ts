import { isCorrectness } from '../../core/issues';
import { type ErrorCode, ERROR_INFO } from '../../shared/errors';
import type { KeyState } from '../../shared/messages';
import type { Category } from '../../shared/settings';
import type { Gate } from '../scheduler';
import type { LiveStatus } from './field';
import type { Kind } from './style';

/**
 * What the Badge says about the field you are in (docs/PLAN.md task 3.9):
 * the number of suggestions, or checking, all good, paused, offline, budget
 * or an error. Pure: the content script passes in what it knows.
 */

export type BadgeState =
  /** Live checking is off here, or nothing was checked yet: the plain Badge. */
  | { kind: 'idle' }
  | { kind: 'checking'; count: number }
  | { kind: 'issues'; count: number; color: Kind }
  | { kind: 'ok' }
  /** Paused from the popup, or switched off (USR-05). */
  | { kind: 'paused' }
  /** NET-05: no network; checks resume on the `online` event. */
  | { kind: 'offline' }
  /** NET-07, NET-12: the day's or the month's budget is used up. */
  | { kind: 'budget'; limit: BudgetLimit }
  | { kind: 'error'; code: ErrorCode };

export type BadgeKind = BadgeState['kind'];

/** Which cap stopped live checks: the day's (until midnight) or the month's (until the 1st). */
export type BudgetLimit = 'day' | 'month';

export interface BadgeInput {
  /** Live checking runs in this field: the site's switch is on and the field can be checked. */
  live: boolean;
  /** The field's live status; null before its LiveField exists. */
  status: LiveStatus | null;
  issues: readonly { category: Category }[];
  /** The first closed gate in front of live checks. */
  gate: Gate | null;
  keyState: KeyState;
  /** Phase 6c: live checks need the key (Claude alone). Absent: they do (LTE-01). */
  needsKey?: boolean;
  /** NET-12: which cap the background last said was reached. */
  budgetLimit?: BudgetLimit;
}

/** The colour of the most important issue: correctness, then clarity, then tone. */
function colorOf(issues: readonly { category: Category }[]): Kind {
  if (issues.some((issue) => isCorrectness(issue.category))) return 'correctness';
  return issues.some((issue) => issue.category !== 'tone') ? 'clarity' : 'tone';
}

export function badgeState(input: BadgeInput): BadgeState {
  if (!input.live) return { kind: 'idle' };
  // NET-01, NET-02: without a working key nothing is checked. LanguageTool
  // needs none, so its Badge never asks for one (LTE-01).
  if (input.needsKey ?? true) {
    if (input.keyState === 'missing') return { kind: 'error', code: 'NO_KEY' };
    if (input.keyState === 'invalid') return { kind: 'error', code: 'BAD_KEY' };
  }
  switch (input.gate) {
    case 'paused':
      return { kind: 'paused' };
    case 'offline':
      return { kind: 'offline' };
    case 'budget':
      return { kind: 'budget', limit: input.budgetLimit ?? 'day' };
    default:
      break;
  }
  const status = input.status ?? { state: 'idle' };
  if (status.state === 'paused') return { kind: 'paused' };
  if (status.state === 'error') {
    if (status.code === 'BUDGET_EXCEEDED')
      return { kind: 'budget', limit: input.budgetLimit ?? 'day' };
    if (status.code === 'OFFLINE') return { kind: 'offline' };
    return { kind: 'error', code: status.code };
  }
  const count = input.issues.length;
  if (status.state === 'checking') return { kind: 'checking', count };
  if (count > 0) return { kind: 'issues', count, color: colorOf(input.issues) };
  return status.state === 'done' ? { kind: 'ok' } : { kind: 'idle' };
}

/** What the Badge says, for its tooltip, its label and the panel. */
export function badgeLabel(state: BadgeState): string {
  switch (state.kind) {
    case 'idle':
      return 'Nib';
    case 'checking':
      return 'Checking…';
    case 'issues':
      return state.count === 1 ? '1 suggestion' : `${state.count} suggestions`;
    case 'ok':
      return 'All good: no suggestions';
    case 'paused':
      return 'Nib is paused';
    case 'offline':
      return "You're offline: checks resume when you're back online";
    case 'budget':
      return state.limit === 'month'
        ? "This month's budget is used up: live checks wait until the 1st"
        : "Today's budget is used up: live checks wait until tomorrow";
    case 'error':
      return ERROR_INFO[state.code].message;
  }
}

/** What the Badge shows: the count, or a sign for the state. */
export function badgeGlyph(state: BadgeState): string {
  switch (state.kind) {
    case 'idle':
    case 'checking':
      return 'N';
    case 'issues':
      return state.count > 99 ? '99+' : String(state.count);
    case 'ok':
      return '✓';
    case 'paused':
      return '‖';
    case 'offline':
      return '○';
    case 'budget':
      return '$';
    case 'error':
      return '!';
  }
}

/** The next local midnight after `now`: when a daily budget starts again (NET-07). */
export function nextMidnight(now: number): number {
  const date = new Date(now);
  date.setHours(24, 0, 0, 0);
  return date.getTime();
}

/** Local midnight on the 1st of next month: when a monthly budget starts again (NET-12). */
export function nextMonthStart(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
}

/** When live checks may try again after a cap was reached (NET-07, NET-12). */
export function budgetResetAt(limit: BudgetLimit, now: number): number {
  return limit === 'month' ? nextMonthStart(now) : nextMidnight(now);
}
