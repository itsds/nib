import type { BudgetState } from '../core/cost';
import type { KeyState } from '../shared/messages';

/** The parts of chrome.action used for the toolbar badge. */
export interface BadgeApi {
  setBadgeText(details: { text: string }): Promise<void>;
  setBadgeBackgroundColor(details: { color: string }): Promise<void>;
  setTitle(details: { title: string }): Promise<void>;
}

const TITLES: Record<KeyState, string> = {
  missing: 'Nib: add your API key',
  invalid: 'Nib: your API key was rejected',
  unknown: 'Nib',
  valid: 'Nib',
};

const RED = '#c62828';
const AMBER = '#b26a00';

/** What the toolbar icon shows: the key's state, then the budget's. */
export interface ToolbarState {
  key: KeyState;
  budget?: { state: BudgetState; limit: 'day' | 'month' };
}

function budgetTitle(budget: NonNullable<ToolbarState['budget']>): string {
  const cap = budget.limit === 'day' ? "today's" : "this month's";
  return budget.state === 'stop'
    ? `Nib: ${cap} budget is used up`
    : `Nib: over 80% of ${cap} budget used`;
}

/**
 * "!" on the toolbar icon while there is no key or the key was rejected
 * (NET-01, NET-02); otherwise "$" from 80% of a budget cap, amber, then red
 * once it is reached (NET-07, task 4.5).
 */
export async function showToolbar(action: BadgeApi, { key, budget }: ToolbarState): Promise<void> {
  if (key === 'missing' || key === 'invalid') {
    await action.setBadgeBackgroundColor({ color: RED });
    await action.setBadgeText({ text: '!' });
    await action.setTitle({ title: TITLES[key] });
    return;
  }
  if (budget && budget.state !== 'ok') {
    await action.setBadgeBackgroundColor({ color: budget.state === 'stop' ? RED : AMBER });
    await action.setBadgeText({ text: '$' });
    await action.setTitle({ title: budgetTitle(budget) });
    return;
  }
  await action.setBadgeText({ text: '' });
  await action.setTitle({ title: TITLES[key] });
}

/** Keeps the last key and budget states and repaints the toolbar only when one changes. */
export function createToolbar(action: BadgeApi) {
  let painted = '';
  const state: ToolbarState = { key: 'unknown' };
  let queue: Promise<unknown> = Promise.resolve();

  function paint(): Promise<void> {
    const next = JSON.stringify(state);
    if (next === painted) return queue.then(() => undefined);
    painted = next;
    const snapshot: ToolbarState = { ...state };
    const run = queue.then(() => showToolbar(action, snapshot));
    queue = run.catch(() => undefined);
    return run.catch(() => undefined);
  }

  return {
    setKey(key: KeyState): Promise<void> {
      state.key = key;
      return paint();
    },
    setBudget(budget: { state: BudgetState; limit: 'day' | 'month' }): Promise<void> {
      state.budget = { state: budget.state, limit: budget.limit };
      return paint();
    },
  };
}
