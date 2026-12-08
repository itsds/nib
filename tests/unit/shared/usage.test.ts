import { describe, expect, it } from 'vitest';
import {
  MAX_MODELS,
  MONTHS_KEPT,
  OTHER_MODELS,
  type PeriodStats,
  addPeriods,
  addToDay,
  compact,
  emptyPeriod,
  emptyStore,
  monthTotal,
  parseUsageStore,
  previousMonth,
  requestPeriod,
} from '../../../src/shared/usage';

function spend(usd: number, model = 'claude-haiku-5-5'): PeriodStats {
  return requestPeriod([{ model, usd, requests: 1, inTokens: 10, outTokens: 5 }], 'check');
}

describe('usage statistics (task 4.6)', () => {
  it('previousMonth crosses the year', () => {
    expect(previousMonth('2026-12')).toBe('2026-11');
    expect(previousMonth('2026-01')).toBe('2025-12');
  });

  it('a request is one check or rewrite and one API call per billed attempt, per model', () => {
    const period = requestPeriod(
      [
        { model: 'a', usd: 1, requests: 1, inTokens: 10, outTokens: 1 },
        { model: 'b', usd: 2, requests: 1, inTokens: 20, outTokens: 2 },
        { model: 'a', usd: 1, requests: 1, inTokens: 10, outTokens: 1 },
      ],
      'rewrite',
    );
    expect(period).toMatchObject({ usd: 4, requests: 3, rewrites: 1, checks: 0 });
    expect(period.models).toEqual({
      a: { usd: 2, requests: 2, inTokens: 20, outTokens: 2 },
      b: { usd: 2, requests: 1, inTokens: 20, outTokens: 2 },
    });
  });

  it(`keeps ${MAX_MODELS} models by cost and adds up the rest as "${OTHER_MODELS}"`, () => {
    let total = emptyPeriod();
    for (let i = 0; i < MAX_MODELS + 3; i += 1) total = addPeriods(total, spend(i + 1, `m${i}`));
    const names = Object.keys(total.models);
    expect(names).toHaveLength(MAX_MODELS);
    expect(names).toContain(OTHER_MODELS);
    expect(names).toContain(`m${MAX_MODELS + 2}`);
    expect(names).not.toContain('m0');
    const sum = Object.values(total.models).reduce((s, m) => s + m.usd, 0);
    expect(sum).toBe(total.usd);
  });

  it('EXT-11: compaction folds days before last month into months and keeps 24 months', () => {
    let store = emptyStore();
    store = addToDay(store, '2026-09-30', spend(1));
    store = addToDay(store, '2026-10-01', spend(2));
    store = addToDay(store, '2026-11-05', spend(4));
    expect(Object.keys(store.days)).toEqual(['2026-10-01', '2026-11-05']);
    expect(store.months['2026-09']?.usd).toBe(1);
    store = compact(store, '2026-12');
    expect(Object.keys(store.days)).toEqual(['2026-11-05']);
    expect(store.months['2026-10']?.usd).toBe(2);
    expect(monthTotal(store, '2026-11').usd).toBe(4);
    expect(monthTotal(store, '2026-10').usd).toBe(2);

    for (let year = 2020; year <= 2025; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        store.months[`${year}-${String(month).padStart(2, '0')}`] = spend(1);
      }
    }
    store = compact(store, '2026-12');
    expect(Object.keys(store.months)).toHaveLength(MONTHS_KEPT);
    expect(Object.keys(store.months).at(-1)).toBe('2026-10');
  });

  it('reads version 1 days (totals only) and rejects damaged data as empty', () => {
    const v1 = { days: { '2026-12-07': { usd: 1, requests: 2, inTokens: 3, outTokens: 4 } } };
    expect(parseUsageStore(v1)).toEqual({
      days: {
        '2026-12-07': {
          usd: 1,
          requests: 2,
          inTokens: 3,
          outTokens: 4,
          checks: 0,
          rewrites: 0,
          accepted: 0,
          dismissed: 0,
          models: {},
        },
      },
      months: {},
    });
    expect(parseUsageStore(undefined)).toEqual(emptyStore());
    expect(parseUsageStore({ days: { '2026-12-07': { usd: -1 } } })).toEqual(emptyStore());
    expect(parseUsageStore({ days: { yesterday: emptyPeriod() } })).toEqual(emptyStore());
  });
});
