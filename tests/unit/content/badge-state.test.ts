import { describe, expect, it } from 'vitest';
import {
  type BadgeInput,
  type BadgeState,
  badgeGlyph,
  badgeLabel,
  badgeState,
  budgetResetAt,
  nextMidnight,
  nextMonthStart,
} from '../../../src/content/live/badge-state';

const base: BadgeInput = {
  live: true,
  status: { state: 'done' },
  issues: [],
  gate: null,
  keyState: 'valid',
};

function state(input: Partial<BadgeInput>): BadgeState {
  return badgeState({ ...base, ...input });
}

describe('badgeState (task 3.9)', () => {
  it('is the plain Badge where live checking is off', () => {
    expect(state({ live: false, issues: [{ category: 'spelling' }] })).toEqual({ kind: 'idle' });
  });

  it('NET-01, NET-02: a missing or invalid key comes before anything else', () => {
    expect(state({ keyState: 'missing', gate: 'offline' })).toEqual({
      kind: 'error',
      code: 'NO_KEY',
    });
    expect(state({ keyState: 'invalid' })).toEqual({ kind: 'error', code: 'BAD_KEY' });
  });

  it('LTE-01: with LanguageTool the Badge never asks for a key', () => {
    expect(state({ keyState: 'missing', needsKey: false })).toEqual({ kind: 'ok' });
    expect(
      state({ keyState: 'invalid', needsKey: false, issues: [{ category: 'spelling' }] }),
    ).toMatchObject({ kind: 'issues', count: 1 });
  });

  it('USR-05, NET-05, NET-07: a closed gate says why', () => {
    expect(state({ gate: 'paused' })).toEqual({ kind: 'paused' });
    expect(state({ gate: 'offline' })).toEqual({ kind: 'offline' });
    expect(state({ gate: 'budget' })).toEqual({ kind: 'budget', limit: 'day' });
  });

  it('NET-12: the budget state says which cap was reached', () => {
    expect(state({ gate: 'budget', budgetLimit: 'month' })).toEqual({
      kind: 'budget',
      limit: 'month',
    });
    expect(
      state({ status: { state: 'error', code: 'BUDGET_EXCEEDED' }, budgetLimit: 'month' }),
    ).toEqual({ kind: 'budget', limit: 'month' });
  });

  it('ignores gates that only wait: typing, a hidden tab', () => {
    expect(state({ gate: 'composing', issues: [{ category: 'spelling' }] })).toMatchObject({
      kind: 'issues',
    });
    expect(state({ gate: 'hidden' })).toEqual({ kind: 'ok' });
  });

  it('maps the field status: paused, budget and offline errors, other errors', () => {
    expect(state({ status: { state: 'paused' } })).toEqual({ kind: 'paused' });
    expect(state({ status: { state: 'error', code: 'BUDGET_EXCEEDED' } })).toEqual({
      kind: 'budget',
      limit: 'day',
    });
    expect(state({ status: { state: 'error', code: 'OFFLINE' } })).toEqual({ kind: 'offline' });
    expect(state({ status: { state: 'error', code: 'RATE_LIMITED' } })).toEqual({
      kind: 'error',
      code: 'RATE_LIMITED',
    });
  });

  it('checking keeps the count it had', () => {
    expect(state({ status: { state: 'checking' }, issues: [{ category: 'grammar' }] })).toEqual({
      kind: 'checking',
      count: 1,
    });
  });

  it('counts the issues and takes the colour of the most important', () => {
    expect(state({ issues: [{ category: 'tone' }] })).toEqual({
      kind: 'issues',
      count: 1,
      color: 'tone',
    });
    expect(state({ issues: [{ category: 'tone' }, { category: 'clarity' }] })).toMatchObject({
      color: 'clarity',
    });
    expect(
      state({
        issues: [{ category: 'tone' }, { category: 'clarity' }, { category: 'punctuation' }],
      }),
    ).toEqual({ kind: 'issues', count: 3, color: 'correctness' });
  });

  it('is all good only after a check finished with nothing', () => {
    expect(state({})).toEqual({ kind: 'ok' });
    expect(state({ status: { state: 'idle' } })).toEqual({ kind: 'idle' });
    expect(state({ status: null })).toEqual({ kind: 'idle' });
  });
});

describe('badgeLabel and badgeGlyph', () => {
  const cases: [BadgeState, string, string][] = [
    [{ kind: 'idle' }, 'Nib', 'N'],
    [{ kind: 'checking', count: 2 }, 'Checking…', 'N'],
    [{ kind: 'issues', count: 1, color: 'correctness' }, '1 suggestion', '1'],
    [{ kind: 'issues', count: 7, color: 'clarity' }, '7 suggestions', '7'],
    [{ kind: 'issues', count: 140, color: 'tone' }, '140 suggestions', '99+'],
    [{ kind: 'ok' }, 'All good: no suggestions', '✓'],
    [{ kind: 'paused' }, 'Nib is paused', '‖'],
    [{ kind: 'offline' }, "You're offline: checks resume when you're back online", '○'],
    [
      { kind: 'budget', limit: 'day' },
      "Today's budget is used up: live checks wait until tomorrow",
      '$',
    ],
    [
      { kind: 'budget', limit: 'month' },
      "This month's budget is used up: live checks wait until the 1st",
      '$',
    ],
  ];

  it.each(cases)('%j reads %s and shows %s', (badge, label, glyph) => {
    expect(badgeLabel(badge)).toBe(label);
    expect(badgeGlyph(badge)).toBe(glyph);
  });

  it('an error shows ! and its message', () => {
    const badge: BadgeState = { kind: 'error', code: 'NO_KEY' };
    expect(badgeGlyph(badge)).toBe('!');
    expect(badgeLabel(badge)).toMatch(/key/i);
  });
});

describe('nextMidnight (NET-07)', () => {
  it('is the next local midnight, also from just after one', () => {
    const evening = new Date(2026, 11, 8, 21, 30).getTime();
    expect(nextMidnight(evening)).toBe(new Date(2026, 11, 9, 0, 0).getTime());
    const justAfter = new Date(2026, 11, 9, 0, 0, 1).getTime();
    expect(nextMidnight(justAfter)).toBe(new Date(2026, 11, 10, 0, 0).getTime());
  });
});

describe('nextMonthStart and budgetResetAt (NET-12)', () => {
  it('is local midnight on the 1st of next month, also across a year', () => {
    expect(nextMonthStart(new Date(2026, 10, 30, 23, 59).getTime())).toBe(
      new Date(2026, 11, 1).getTime(),
    );
    expect(nextMonthStart(new Date(2026, 11, 1, 0, 0, 1).getTime())).toBe(
      new Date(2027, 0, 1).getTime(),
    );
  });

  it('waits for the cap that was reached', () => {
    const now = new Date(2026, 11, 8, 21, 30).getTime();
    expect(budgetResetAt('day', now)).toBe(nextMidnight(now));
    expect(budgetResetAt('month', now)).toBe(nextMonthStart(now));
  });
});
