import { z } from './zod';

/**
 * Usage statistics (docs/PLAN.md tasks 1.10 and 4.6): what Nib spent, per
 * local day and per model, how many checks and rewrites it sent and how
 * many suggestions you accepted or dismissed. Numbers and model IDs only,
 * never text (PRV-04).
 *
 * Days of this month and the last are kept one by one; older days are
 * folded into their month, so the store stays small however long Nib runs
 * (EXT-11). Version 1 stored days with totals only; those still read, with
 * no model breakdown and no counts.
 */

export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_KEY = /^\d{4}-\d{2}$/;

/** Months kept after their days are folded in. */
export const MONTHS_KEPT = 24;
/** Models listed per day or month; any more are added up under OTHER_MODELS. */
export const MAX_MODELS = 8;
export const OTHER_MODELS = 'other';

const count = z.number().int().nonnegative();

export const tokenStatsSchema = z.object({
  usd: z.number().nonnegative(),
  /** API calls billed: a check split in two or a refusal fallback is more than one. */
  requests: count,
  inTokens: count,
  outTokens: count,
});
export type TokenStats = z.infer<typeof tokenStatsSchema>;

export const periodStatsSchema = tokenStatsSchema.extend({
  checks: count.default(0),
  rewrites: count.default(0),
  accepted: count.default(0),
  dismissed: count.default(0),
  models: z.record(z.string().min(1).max(100), tokenStatsSchema).default({}),
});
export type PeriodStats = z.infer<typeof periodStatsSchema>;

export const usageStoreSchema = z.object({
  days: z.record(z.string().regex(DAY_KEY), periodStatsSchema),
  months: z.record(z.string().regex(MONTH_KEY), periodStatsSchema).default({}),
});
export type UsageStore = z.infer<typeof usageStoreSchema>;

export type RequestKind = 'check' | 'rewrite';
export type SuggestionEvent = 'accepted' | 'dismissed';

export function emptyTokens(): TokenStats {
  return { usd: 0, requests: 0, inTokens: 0, outTokens: 0 };
}

export function emptyPeriod(): PeriodStats {
  return { ...emptyTokens(), checks: 0, rewrites: 0, accepted: 0, dismissed: 0, models: {} };
}

export function emptyStore(): UsageStore {
  return { days: {}, months: {} };
}

/** The stored value, or an empty store when it is missing or damaged. */
export function parseUsageStore(value: unknown): UsageStore {
  const parsed = usageStoreSchema.safeParse(value);
  return parsed.success ? parsed.data : emptyStore();
}

function addTokens(into: TokenStats, from: TokenStats): TokenStats {
  return {
    usd: into.usd + from.usd,
    requests: into.requests + from.requests,
    inTokens: into.inTokens + from.inTokens,
    outTokens: into.outTokens + from.outTokens,
  };
}

/** At most MAX_MODELS by name; the rest added up under OTHER_MODELS. */
function capModels(models: Record<string, TokenStats>): Record<string, TokenStats> {
  const names = Object.keys(models);
  if (names.length <= MAX_MODELS) return models;
  const byCost = names
    .filter((name) => name !== OTHER_MODELS)
    .sort((a, b) => (models[b] as TokenStats).usd - (models[a] as TokenStats).usd);
  const kept = byCost.slice(0, MAX_MODELS - 1);
  let other = models[OTHER_MODELS] ?? emptyTokens();
  for (const name of byCost.slice(MAX_MODELS - 1))
    other = addTokens(other, models[name] as TokenStats);
  return {
    ...Object.fromEntries(kept.map((name) => [name, models[name] as TokenStats])),
    [OTHER_MODELS]: other,
  };
}

/** Two periods added up. */
export function addPeriods(a: PeriodStats, b: PeriodStats): PeriodStats {
  const models: Record<string, TokenStats> = { ...a.models };
  for (const [name, stats] of Object.entries(b.models)) {
    models[name] = addTokens(models[name] ?? emptyTokens(), stats);
  }
  return {
    ...addTokens(a, b),
    checks: a.checks + b.checks,
    rewrites: a.rewrites + b.rewrites,
    accepted: a.accepted + b.accepted,
    dismissed: a.dismissed + b.dismissed,
    models: capModels(models),
  };
}

/** One request's billed attempts, priced, as a period of their own. */
export function requestPeriod(
  attempts: readonly (TokenStats & { model: string })[],
  kind: RequestKind,
): PeriodStats {
  const period = emptyPeriod();
  period[kind === 'check' ? 'checks' : 'rewrites'] = 1;
  for (const { model, ...stats } of attempts) {
    period.usd += stats.usd;
    period.requests += stats.requests;
    period.inTokens += stats.inTokens;
    period.outTokens += stats.outTokens;
    period.models[model] = addTokens(period.models[model] ?? emptyTokens(), stats);
  }
  period.models = capModels(period.models);
  return period;
}

/** The month before `month` (YYYY-MM). */
export function previousMonth(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
}

/**
 * Monthly compaction (EXT-11): days before last month are folded into their
 * month, and only the most recent MONTHS_KEPT months stay.
 */
export function compact(store: UsageStore, thisMonth: string): UsageStore {
  const keepFrom = previousMonth(thisMonth);
  const days: Record<string, PeriodStats> = {};
  const months: Record<string, PeriodStats> = { ...store.months };
  for (const [day, stats] of Object.entries(store.days)) {
    const month = day.slice(0, 7);
    if (month >= keepFrom) days[day] = stats;
    else months[month] = addPeriods(months[month] ?? emptyPeriod(), stats);
  }
  const keptMonths = Object.keys(months).sort().slice(-MONTHS_KEPT);
  return {
    days: Object.fromEntries(
      Object.keys(days)
        .sort()
        .map((d) => [d, days[d] as PeriodStats]),
    ),
    months: Object.fromEntries(keptMonths.map((m) => [m, months[m] as PeriodStats])),
  };
}

/** Add `period` to `day`, then compact. */
export function addToDay(store: UsageStore, day: string, period: PeriodStats): UsageStore {
  const days = { ...store.days, [day]: addPeriods(store.days[day] ?? emptyPeriod(), period) };
  return compact({ days, months: store.months }, day.slice(0, 7));
}

/** Everything in one month: its days, or its folded total. */
export function monthTotal(store: UsageStore, month: string): PeriodStats {
  let total = store.months[month] ?? emptyPeriod();
  for (const [day, stats] of Object.entries(store.days)) {
    if (day.startsWith(month)) total = addPeriods(total, stats);
  }
  return total;
}
