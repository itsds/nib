import { z } from 'zod';
import {
  type BudgetState,
  budgetState,
  costOf,
  localDay,
  localMonth,
  totalCost,
} from '../core/cost';
import { estimateTokens, rewriteMaxTokens } from '../engine/prompts/rewrite';
import { STORAGE_KEYS, USAGE_DAYS_KEPT } from '../shared/constants';
import type { Usage } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import { type KeyValueArea, localArea } from '../shared/storage';
import type { RewriteBudget } from './rewrite-port';

/**
 * Budget guard (docs/PLAN.md tasks 1.10 and 4.5): estimate a rewrite's cost
 * before the request, record what it really cost after it, and enforce the
 * daily and monthly caps (NET-07). Both roll over at your local midnight and
 * on the first of your local month (NET-10). Usage is kept per local day as
 * numbers only (PRV-04).
 */

const daySchema = z.object({
  usd: z.number().nonnegative(),
  requests: z.number().int().nonnegative(),
  inTokens: z.number().int().nonnegative(),
  outTokens: z.number().int().nonnegative(),
});
export type DayUsage = z.infer<typeof daySchema>;

const usageSchema = z.object({
  days: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), daySchema),
});

const EMPTY_DAY: DayUsage = { usd: 0, requests: 0, inTokens: 0, outTokens: 0 };

/** The system prompt and the style profile: about this many tokens on top of your text. */
export const PROMPT_OVERHEAD_TOKENS = 600;

/**
 * What a rewrite will probably cost: your text plus the prompt in, and about
 * twice your text plus some thinking out, never more than the request allows.
 */
export function estimateRewrite(model: string, text: string): number {
  const inTokens = estimateTokens(text) + PROMPT_OVERHEAD_TOKENS;
  const outTokens = Math.min(rewriteMaxTokens(text), 2 * estimateTokens(text) + 400);
  return costOf({ model, inTokens, outTokens });
}

export interface BudgetStatus {
  spentTodayUsd: number;
  /** The daily cap. */
  capUsd: number;
  spentMonthUsd: number;
  monthlyCapUsd: number;
  /** The worse of the two: warn from 80% of either cap, stop once either is reached. */
  state: BudgetState;
  /** Which cap `state` is about; the day's when both are equal. */
  limit: 'day' | 'month';
}

const RANK: Record<BudgetState, number> = { ok: 0, warn: 1, stop: 2 };

/** Spend against both caps. */
export function statusOf(
  spentTodayUsd: number,
  spentMonthUsd: number,
  caps: { dailyUsd: number; monthlyUsd: number },
): BudgetStatus {
  const day = budgetState(spentTodayUsd, caps.dailyUsd);
  const month = budgetState(spentMonthUsd, caps.monthlyUsd);
  const monthWorse = RANK[month] > RANK[day];
  return {
    spentTodayUsd,
    capUsd: caps.dailyUsd,
    spentMonthUsd,
    monthlyCapUsd: caps.monthlyUsd,
    state: monthWorse ? month : day,
    limit: monthWorse ? 'month' : 'day',
  };
}

export interface Budget extends RewriteBudget {
  status(): Promise<BudgetStatus>;
  /** Usage per local day (YYYY-MM-DD), for the options page. */
  days(): Promise<Record<string, DayUsage>>;
}

export interface BudgetDeps {
  settings: Pick<SettingsStore, 'get'>;
  area?: KeyValueArea;
  now?: () => number;
  /** Told whenever a status is worked out, so the toolbar can show the warning (task 4.5). */
  onStatus?: (status: BudgetStatus) => void;
}

export function createBudget({
  settings,
  area = localArea(),
  now = Date.now,
  onStatus,
}: BudgetDeps): Budget {
  const key = STORAGE_KEYS.usage;
  // Records are written one at a time, so two rewrites finishing together both count.
  let queue: Promise<unknown> = Promise.resolve();

  async function days(): Promise<Record<string, DayUsage>> {
    const parsed = usageSchema.safeParse((await area.get(key))[key]);
    return parsed.success ? parsed.data.days : {};
  }

  /** What you spent today and this month, by your local calendar (NET-10). */
  async function spent(): Promise<{ day: number; month: number }> {
    const all = await days();
    const time = now();
    const month = localMonth(time);
    let monthUsd = 0;
    for (const [day, usage] of Object.entries(all))
      if (day.startsWith(month)) monthUsd += usage.usd;
    return { day: all[localDay(time)]?.usd ?? 0, month: monthUsd };
  }

  async function current(): Promise<BudgetStatus> {
    const [{ budget }, usd] = await Promise.all([settings.get(), spent()]);
    const status = statusOf(usd.day, usd.month, budget);
    onStatus?.(status);
    return status;
  }

  async function write(usages: readonly Usage[]): Promise<void> {
    const all = await days();
    const day = localDay(now());
    const current = all[day] ?? EMPTY_DAY;
    all[day] = {
      usd: current.usd + totalCost(usages),
      requests: current.requests + 1,
      inTokens: current.inTokens + usages.reduce((sum, u) => sum + u.inTokens, 0),
      outTokens: current.outTokens + usages.reduce((sum, u) => sum + u.outTokens, 0),
    };
    // Keep the most recent days only.
    const kept = Object.keys(all).sort().slice(-USAGE_DAYS_KEPT);
    await area.set({ [key]: { days: Object.fromEntries(kept.map((d) => [d, all[d]])) } });
  }

  return {
    async allow({ model, text, confirmed }) {
      const [{ budget }, usd] = await Promise.all([settings.get(), spent()]);
      const cost = estimateRewrite(model, text);
      if (usd.day + cost <= budget.dailyUsd && usd.month + cost <= budget.monthlyUsd) {
        return { ok: true };
      }
      // Over the cap: a confirmed rewrite goes ahead unless the hard stop is on.
      if (confirmed && !budget.hardStop) return { ok: true };
      return { ok: false, canOverride: !budget.hardStop };
    },

    record(usages) {
      const run = queue.then(() => write(usages));
      queue = run.catch(() => undefined);
      // The toolbar learns of a cap crossed by this request.
      return run.then(() => {
        if (onStatus) void current().catch(() => undefined);
      });
    },

    status: current,

    days,
  };
}
