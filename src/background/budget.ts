import { z } from 'zod';
import { type BudgetState, budgetState, costOf, localDay, totalCost } from '../core/cost';
import { estimateTokens, rewriteMaxTokens } from '../engine/prompts/rewrite';
import { STORAGE_KEYS, USAGE_DAYS_KEPT } from '../shared/constants';
import type { Usage } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import { type KeyValueArea, localArea } from '../shared/storage';
import type { RewriteBudget } from './rewrite-port';

/**
 * Budget guard v1 (docs/PLAN.md task 1.10): estimate a rewrite's cost before
 * the request, record what it really cost after it, and enforce the daily
 * cap (NET-07). Usage is kept per local day as numbers only (PRV-04). The
 * monthly cap arrives in Phase 4.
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
  capUsd: number;
  state: BudgetState;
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
}

export function createBudget({ settings, area = localArea(), now = Date.now }: BudgetDeps): Budget {
  const key = STORAGE_KEYS.usage;
  // Records are written one at a time, so two rewrites finishing together both count.
  let queue: Promise<unknown> = Promise.resolve();

  async function days(): Promise<Record<string, DayUsage>> {
    const parsed = usageSchema.safeParse((await area.get(key))[key]);
    return parsed.success ? parsed.data.days : {};
  }

  async function today(): Promise<DayUsage> {
    return (await days())[localDay(now())] ?? EMPTY_DAY;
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
      const [{ budget }, spent] = await Promise.all([settings.get(), today()]);
      if (spent.usd + estimateRewrite(model, text) <= budget.dailyUsd) return { ok: true };
      // Over the cap: a confirmed rewrite goes ahead unless the hard stop is on.
      if (confirmed && !budget.hardStop) return { ok: true };
      return { ok: false, canOverride: !budget.hardStop };
    },

    record(usages) {
      const run = queue.then(() => write(usages));
      queue = run.catch(() => undefined);
      return run;
    },

    async status() {
      const [{ budget }, spent] = await Promise.all([settings.get(), today()]);
      return {
        spentTodayUsd: spent.usd,
        capUsd: budget.dailyUsd,
        state: budgetState(spent.usd, budget.dailyUsd),
      };
    },

    days,
  };
}
