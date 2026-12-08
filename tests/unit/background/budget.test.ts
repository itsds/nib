import { describe, expect, it } from 'vitest';
import {
  type BudgetStatus,
  createBudget,
  estimateRewrite,
  statusOf,
} from '../../../src/background/budget';
import { STORAGE_KEYS } from '../../../src/shared/constants';
import { MONTHS_KEPT } from '../../../src/shared/usage';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-5-5';
const SONNET = 'claude-sonnet-5-5';
/** 1M input tokens of Opus 5.5: $4. */
const FOUR_DOLLARS = { model: OPUS, inTokens: 1_000_000, outTokens: 0 };

function setup(
  budget: { dailyUsd?: number; monthlyUsd?: number; hardStop?: boolean } = {},
  start = new Date(2026, 11, 7, 12).getTime(),
) {
  const mem = memoryStorage();
  const settings = createSettingsStore(mem.area, mem.changes);
  let time = start;
  const ready = settings.update((s) => ({ ...s, budget: { ...s.budget, ...budget } }));
  const store = createBudget({ settings, area: mem.area, now: () => time });
  return {
    store,
    mem,
    ready,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe('estimateRewrite', () => {
  it('grows with the text and stays a few cents for a normal email on Opus 5.5', () => {
    const small = estimateRewrite(OPUS, 'hello');
    const email = estimateRewrite(OPUS, 'word '.repeat(200));
    expect(small).toBeGreaterThan(0);
    expect(email).toBeGreaterThan(small);
    expect(email).toBeLessThan(0.05);
    expect(estimateRewrite('claude-haiku-5-5', 'word '.repeat(200))).toBeLessThan(email);
  });
});

describe('NET-07: the daily cap', () => {
  it('allows a rewrite that fits under the cap', async () => {
    const { store, ready } = setup({ dailyUsd: 1 });
    await ready;
    expect(await store.allow({ model: OPUS, text: 'hello', confirmed: false })).toEqual({
      ok: true,
    });
  });

  it('blocks once the cap is reached; with the hard stop on, even when confirmed', async () => {
    const { store, ready } = setup({ dailyUsd: 4, hardStop: true });
    await ready;
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect(await store.allow({ model: OPUS, text: 'hello', confirmed: false })).toEqual({
      ok: false,
      canOverride: false,
    });
    expect(await store.allow({ model: OPUS, text: 'hello', confirmed: true })).toEqual({
      ok: false,
      canOverride: false,
    });
  });

  it('asks for confirmation when the hard stop is off', async () => {
    const { store, ready } = setup({ dailyUsd: 4, hardStop: false });
    await ready;
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect(await store.allow({ model: OPUS, text: 'hello', confirmed: false })).toEqual({
      ok: false,
      canOverride: true,
    });
    expect(await store.allow({ model: OPUS, text: 'hello', confirmed: true })).toEqual({
      ok: true,
    });
  });

  it('counts the estimate: a rewrite that would cross the cap asks first', async () => {
    const { store, ready } = setup({ dailyUsd: 0.01, hardStop: false });
    await ready;
    const verdict = await store.allow({
      model: OPUS,
      text: 'word '.repeat(2_000),
      confirmed: false,
    });
    expect(verdict).toEqual({ ok: false, canOverride: true });
  });

  it("reports today's spend: ok, warn from 80%, stop at the cap", async () => {
    const { store, ready } = setup({ dailyUsd: 10, monthlyUsd: 100 });
    await ready;
    expect(await store.status()).toEqual({
      spentTodayUsd: 0,
      capUsd: 10,
      spentMonthUsd: 0,
      monthlyCapUsd: 100,
      state: 'ok',
      limit: 'day',
    });
    await store.record([FOUR_DOLLARS, FOUR_DOLLARS], 'rewrite');
    expect(await store.status()).toMatchObject({ spentTodayUsd: 8, state: 'warn', limit: 'day' });
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect((await store.status()).state).toBe('stop');
  });
});

describe('NET-07: the monthly cap (task 4.5)', () => {
  const DAY = 24 * 60 * 60_000;

  it("adds up this month's days and stops at the monthly cap even under the daily one", async () => {
    const { store, ready, advance } = setup(
      { dailyUsd: 6, monthlyUsd: 10, hardStop: true },
      new Date(2026, 11, 1, 9).getTime(),
    );
    await ready;
    await store.record([FOUR_DOLLARS], 'rewrite');
    advance(DAY);
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect(await store.status()).toEqual({
      spentTodayUsd: 4,
      capUsd: 6,
      spentMonthUsd: 8,
      monthlyCapUsd: 10,
      state: 'warn',
      limit: 'month',
    });
    advance(DAY);
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect(await store.status()).toMatchObject({
      spentTodayUsd: 4,
      spentMonthUsd: 12,
      state: 'stop',
      limit: 'month',
    });
    // Today is under the daily cap, but the month is used up.
    expect(await store.allow({ model: OPUS, text: 'hello', confirmed: true })).toEqual({
      ok: false,
      canOverride: false,
    });
  });

  it('a rewrite that would cross the monthly cap asks first when the hard stop is off', async () => {
    const { store, ready } = setup({ dailyUsd: 100, monthlyUsd: 4.001, hardStop: false });
    await ready;
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect(await store.allow({ model: OPUS, text: 'word '.repeat(200), confirmed: false })).toEqual(
      { ok: false, canOverride: true },
    );
    expect(await store.allow({ model: OPUS, text: 'hello', confirmed: true })).toEqual({
      ok: true,
    });
  });

  it('NET-10: a new month starts at local midnight on the first', async () => {
    const { store, ready, advance } = setup(
      { dailyUsd: 100, monthlyUsd: 10 },
      new Date(2026, 10, 30, 23, 58).getTime(),
    );
    await ready;
    await store.record([FOUR_DOLLARS, FOUR_DOLLARS, FOUR_DOLLARS], 'rewrite');
    expect(await store.status()).toMatchObject({ spentMonthUsd: 12, state: 'stop' });
    advance(3 * 60_000);
    expect(await store.status()).toMatchObject({
      spentTodayUsd: 0,
      spentMonthUsd: 0,
      state: 'ok',
    });
    // Last month's days are still kept for the dashboard.
    expect(Object.keys((await store.usage()).days)).toEqual(['2026-11-30']);
  });

  it('tells the toolbar each status it works out, and after each recorded request', async () => {
    const seen: BudgetStatus[] = [];
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    await settings.update((s) => ({ ...s, budget: { ...s.budget, dailyUsd: 5 } }));
    const store = createBudget({
      settings,
      area: mem.area,
      now: () => new Date(2026, 11, 7, 12).getTime(),
      onStatus: (status) => seen.push(status),
    });
    await store.record([FOUR_DOLLARS], 'rewrite');
    await expect.poll(() => seen.at(-1)?.state).toBe('warn');
    await store.status();
    expect(seen.at(-1)).toMatchObject({ spentTodayUsd: 4, state: 'warn', limit: 'day' });
  });
});

describe('statusOf', () => {
  it('reports the worse of the two caps; the day wins a tie', () => {
    const caps = { dailyUsd: 1, monthlyUsd: 10 };
    expect(statusOf(0.1, 1, caps)).toMatchObject({ state: 'ok', limit: 'day' });
    expect(statusOf(0.9, 1, caps)).toMatchObject({ state: 'warn', limit: 'day' });
    expect(statusOf(0.1, 9, caps)).toMatchObject({ state: 'warn', limit: 'month' });
    expect(statusOf(0.9, 10, caps)).toMatchObject({ state: 'stop', limit: 'month' });
    expect(statusOf(1, 10, caps)).toMatchObject({ state: 'stop', limit: 'day' });
    // A cap of 0 means no spending.
    expect(statusOf(0, 0, { dailyUsd: 1, monthlyUsd: 0 })).toMatchObject({
      state: 'stop',
      limit: 'month',
    });
  });
});

describe('recording usage', () => {
  it('NET-10: starts a new day at local midnight', async () => {
    const { store, ready, advance } = setup(
      { dailyUsd: 10 },
      new Date(2026, 11, 7, 23, 59).getTime(),
    );
    await ready;
    await store.record([FOUR_DOLLARS], 'rewrite');
    advance(2 * 60_000);
    expect((await store.status()).spentTodayUsd).toBe(0);
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect(Object.keys((await store.usage()).days)).toEqual(['2026-12-07', '2026-12-08']);
  });

  it('counts two requests that finish together, per kind and per model (task 4.6)', async () => {
    const { store, ready } = setup();
    await ready;
    await Promise.all([
      store.record([FOUR_DOLLARS], 'rewrite'),
      store.record([{ model: HAIKU, inTokens: 50_000, outTokens: 200_000 }], 'check'),
      store.count('accepted', 2),
      store.count('dismissed'),
    ]);
    expect((await store.usage()).days).toEqual({
      '2026-12-07': {
        usd: 4.105,
        requests: 2,
        inTokens: 1_050_000,
        outTokens: 200_000,
        checks: 1,
        rewrites: 1,
        accepted: 2,
        dismissed: 1,
        models: {
          [OPUS]: { usd: 4, requests: 1, inTokens: 1_000_000, outTokens: 0 },
          // 50,000 in at $0.10 and 200,000 out at $0.50 per million.
          [HAIKU]: { usd: 0.105, requests: 1, inTokens: 50_000, outTokens: 200_000 },
        },
      },
    });
  });

  it('a refusal fallback or a split check is one request and several API calls', async () => {
    const { store, ready } = setup();
    await ready;
    await store.record(
      [
        { model: OPUS, inTokens: 10, outTokens: 0 },
        { model: SONNET, inTokens: 10, outTokens: 5 },
      ],
      'rewrite',
    );
    const day = (await store.usage()).days['2026-12-07'];
    expect(day).toMatchObject({ rewrites: 1, requests: 2 });
    expect(Object.keys(day?.models ?? {})).toEqual([OPUS, SONNET]);
  });

  it('EXT-11: days before last month fold into their month; the store stays small', async () => {
    const { store, ready, advance, mem } = setup({}, new Date(2024, 0, 1, 12).getTime());
    await ready;
    let total = 0;
    // Three years of daily use with three models: 1,096 days.
    for (let i = 0; i < 1_096; i += 1) {
      await store.record(
        [
          { model: OPUS, inTokens: 1_000, outTokens: 500 },
          { model: HAIKU, inTokens: 2_000, outTokens: 100 },
          { model: SONNET, inTokens: 10, outTokens: 10 },
        ],
        'check',
      );
      await store.count('accepted');
      total += 1;
      advance(24 * 60 * 60_000);
    }
    const usage = await store.usage();
    // The last write was on 2026-12-31: November's and December's days stay one by one.
    const days = Object.keys(usage.days);
    expect(days).toHaveLength(30 + 31);
    expect([days[0], days.at(-1)]).toEqual(['2026-11-01', '2026-12-31']);
    const months = Object.keys(usage.months);
    expect(months).toHaveLength(MONTHS_KEPT);
    expect([months[0], months.at(-1)]).toEqual(['2024-11', '2026-10']);
    expect(usage.months['2026-10']).toMatchObject({ checks: 31, accepted: 31, requests: 93 });
    expect(Object.keys(usage.months['2026-10']?.models ?? {})).toEqual([OPUS, HAIKU, SONNET]);
    // Nothing is lost in what is kept: 2024-11 to 2026-12 is 791 days.
    const counted = [...Object.values(usage.days), ...Object.values(usage.months)].reduce(
      (sum, period) => sum + period.checks,
      0,
    );
    expect(counted).toBe(791);
    expect(total).toBe(1_096);
    // Well inside storage.local's 10 MB: a few tens of kilobytes.
    expect(JSON.stringify(mem.data.get(STORAGE_KEYS.usage)).length).toBeLessThan(64_000);
    // Three years of writes, each read back and checked: slow on a busy CI runner.
  }, 30_000);

  it('PRV-04: stores numbers and model IDs only', async () => {
    const { store, ready, mem } = setup();
    await ready;
    await store.record([{ model: OPUS, inTokens: 10, outTokens: 5 }], 'rewrite');
    await store.count('dismissed');
    const stored = JSON.stringify(mem.data.get(STORAGE_KEYS.usage));
    const strings = stored.match(/"[^"]*"/g) ?? [];
    const allowed = new Set([
      'days',
      'months',
      '2026-12-07',
      'usd',
      'requests',
      'inTokens',
      'outTokens',
      'checks',
      'rewrites',
      'accepted',
      'dismissed',
      'models',
      OPUS,
    ]);
    expect(strings.map((q) => q.slice(1, -1)).filter((x) => !allowed.has(x))).toEqual([]);
  });

  it('reads usage stored by version 1 (totals per day only)', async () => {
    const { store, ready, mem } = setup();
    await ready;
    await mem.area.set({
      [STORAGE_KEYS.usage]: {
        days: { '2026-12-07': { usd: 0.5, requests: 3, inTokens: 100, outTokens: 50 } },
      },
    });
    expect((await store.status()).spentTodayUsd).toBe(0.5);
    await store.record([FOUR_DOLLARS], 'rewrite');
    expect((await store.usage()).days['2026-12-07']).toEqual({
      usd: 4.5,
      requests: 4,
      inTokens: 1_000_100,
      outTokens: 50,
      checks: 0,
      rewrites: 1,
      accepted: 0,
      dismissed: 0,
      models: { [OPUS]: { usd: 4, requests: 1, inTokens: 1_000_000, outTokens: 0 } },
    });
  });

  it('starts from zero when the stored usage is damaged', async () => {
    const { store, ready, mem } = setup();
    await ready;
    await mem.area.set({ [STORAGE_KEYS.usage]: { days: { bad: 1 } } });
    expect(await store.usage()).toEqual({ days: {}, months: {} });
    expect((await store.status()).spentTodayUsd).toBe(0);
  });
});
