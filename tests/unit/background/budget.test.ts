import { describe, expect, it } from 'vitest';
import { createBudget, estimateRewrite } from '../../../src/background/budget';
import { STORAGE_KEYS, USAGE_DAYS_KEPT } from '../../../src/shared/constants';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const OPUS = 'claude-opus-5-5';
/** 1M input tokens of Opus 5.5: $4. */
const FOUR_DOLLARS = { model: OPUS, inTokens: 1_000_000, outTokens: 0 };

function setup(
  budget: { dailyUsd?: number; hardStop?: boolean } = {},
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
    await store.record([FOUR_DOLLARS]);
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
    await store.record([FOUR_DOLLARS]);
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
    const { store, ready } = setup({ dailyUsd: 10 });
    await ready;
    expect(await store.status()).toEqual({ spentTodayUsd: 0, capUsd: 10, state: 'ok' });
    await store.record([FOUR_DOLLARS, FOUR_DOLLARS]);
    expect(await store.status()).toEqual({ spentTodayUsd: 8, capUsd: 10, state: 'warn' });
    await store.record([FOUR_DOLLARS]);
    expect((await store.status()).state).toBe('stop');
  });
});

describe('recording usage', () => {
  it('NET-10: starts a new day at local midnight', async () => {
    const { store, ready, advance } = setup(
      { dailyUsd: 10 },
      new Date(2026, 11, 7, 23, 59).getTime(),
    );
    await ready;
    await store.record([FOUR_DOLLARS]);
    advance(2 * 60_000);
    expect((await store.status()).spentTodayUsd).toBe(0);
    await store.record([FOUR_DOLLARS]);
    expect(Object.keys(await store.days())).toEqual(['2026-12-07', '2026-12-08']);
  });

  it('counts two rewrites that finish together', async () => {
    const { store, ready } = setup();
    await ready;
    await Promise.all([store.record([FOUR_DOLLARS]), store.record([FOUR_DOLLARS])]);
    expect(await store.days()).toEqual({
      '2026-12-07': { usd: 8, requests: 2, inTokens: 2_000_000, outTokens: 0 },
    });
  });

  it('PRV-04: stores numbers per day only, and only the most recent days', async () => {
    const { store, ready, advance, mem } = setup();
    await ready;
    for (let i = 0; i < USAGE_DAYS_KEPT + 3; i += 1) {
      await store.record([{ model: OPUS, inTokens: 10, outTokens: 5 }]);
      advance(24 * 60 * 60_000);
    }
    const days = Object.keys(await store.days());
    expect(days).toHaveLength(USAGE_DAYS_KEPT);
    expect(days[0]).toBe('2026-12-10');
    const stored = JSON.stringify(mem.data.get(STORAGE_KEYS.usage));
    expect(stored).not.toMatch(/claude|model/);
  });

  it('starts from zero when the stored usage is damaged', async () => {
    const { store, ready, mem } = setup();
    await ready;
    await mem.area.set({ [STORAGE_KEYS.usage]: { days: { bad: 1 } } });
    expect(await store.days()).toEqual({});
    expect((await store.status()).spentTodayUsd).toBe(0);
  });
});
