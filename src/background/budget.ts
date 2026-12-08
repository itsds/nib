import { type BudgetState, budgetState, costOf, localDay, localMonth } from '../core/cost';
import { estimateTokens, rewriteMaxTokens } from '../engine/prompts/rewrite';
import { STORAGE_KEYS } from '../shared/constants';
import type { Usage } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import { type KeyValueArea, localArea } from '../shared/storage';
import {
  type PeriodStats,
  type RequestKind,
  type SuggestionEvent,
  type UsageStore,
  addToDay,
  emptyPeriod,
  monthTotal,
  parseUsageStore,
  requestPeriod,
} from '../shared/usage';
import type { RewriteBudget } from './rewrite-port';

/**
 * Budget guard and usage meter (docs/PLAN.md tasks 1.10, 4.5 and 4.6):
 * estimate a rewrite's cost before the request, record what every request
 * really cost after it, and enforce the daily and monthly caps (NET-07).
 * Both roll over at your local midnight and on the first of your local
 * month (NET-10). Usage is kept per local day and per model, with the
 * accepted and dismissed counts, as numbers only (PRV-04); older days are
 * folded into months (EXT-11, src/shared/usage.ts).
 */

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
  /** Suggestions you accepted or dismissed (task 4.6). */
  count(event: SuggestionEvent, n?: number): Promise<void>;
  /** Every stored day and month, for the usage dashboard. */
  usage(): Promise<UsageStore>;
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
  // Writes go one at a time, so two requests finishing together both count.
  let queue: Promise<unknown> = Promise.resolve();

  async function usage(): Promise<UsageStore> {
    return parseUsageStore((await area.get(key))[key]);
  }

  /** What you spent today and this month, by your local calendar (NET-10). */
  async function spent(): Promise<{ day: number; month: number }> {
    const store = await usage();
    const time = now();
    return {
      day: store.days[localDay(time)]?.usd ?? 0,
      month: monthTotal(store, localMonth(time)).usd,
    };
  }

  /** Add a period to today, one write at a time. */
  function add(period: PeriodStats): Promise<void> {
    const run = queue.then(async () => {
      const next = addToDay(await usage(), localDay(now()), period);
      await area.set({ [key]: next });
    });
    queue = run.catch(() => undefined);
    return run;
  }

  async function current(): Promise<BudgetStatus> {
    const [{ budget }, usd] = await Promise.all([settings.get(), spent()]);
    const status = statusOf(usd.day, usd.month, budget);
    onStatus?.(status);
    return status;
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

    record(usages: readonly Usage[], kind: RequestKind) {
      const attempts = usages.map((u) => ({
        model: u.model,
        usd: costOf(u),
        requests: 1,
        inTokens: u.inTokens,
        outTokens: u.outTokens,
      }));
      // The toolbar learns of a cap crossed by this request.
      return add(requestPeriod(attempts, kind)).then(() => {
        if (onStatus) void current().catch(() => undefined);
      });
    },

    count(event, n = 1) {
      if (n <= 0) return Promise.resolve();
      return add({ ...emptyPeriod(), [event]: n });
    },

    status: current,
    usage,
  };
}
