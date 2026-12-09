import { LANGUAGETOOL_MODEL } from '../shared/engine-settings';
import type { Usage } from '../shared/messages';

/**
 * Prices and budget maths (docs/PLAN.md D-14). Pure functions, no storage.
 *
 * Prices are US dollars per million tokens, from Anthropic's model list as of
 * November 2026. Update this table if Anthropic changes prices. Spend shown in
 * Nib is an estimate: the Anthropic Console has the real bill.
 */

export interface Price {
  input: number;
  output: number;
  /** A second rate card above a prompt length (Claude Haiku 5.5 over 100K tokens). */
  long?: { overInputTokens: number; input: number; output: number };
}

export const PRICES: Readonly<Record<string, Price>> = {
  'claude-haiku-5-5': {
    input: 0.1,
    output: 0.5,
    long: { overInputTokens: 100_000, input: 0.5, output: 2.5 },
  },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-fable-5-2': { input: 8, output: 40 },
  // A LanguageTool server you run costs Nib nothing (Phase 6c, LTE-17).
  [LANGUAGETOOL_MODEL]: { input: 0, output: 0 },
};

/** A model missing from the table is priced as the most expensive one: spend is never under-counted. */
export const UNKNOWN_PRICE: Price = Object.values(PRICES).reduce((max, price) =>
  price.output > max.output ? price : max,
);

/** The share of a cap at which Nib warns (PLAN section 4, "Budget defaults"). */
export const WARN_AT = 0.8;

export function priceOf(model: string): Price {
  // Dated or suffixed IDs ("claude-opus-5-5-20261101") use their family's price.
  const exact = PRICES[model];
  if (exact) return exact;
  const family = Object.keys(PRICES)
    .filter((id) => model.startsWith(`${id}-`))
    .sort((a, b) => b.length - a.length)[0];
  return family ? (PRICES[family] ?? UNKNOWN_PRICE) : UNKNOWN_PRICE;
}

/** The cost of one billed attempt, in dollars. */
export function costOf(usage: Usage): number {
  const price = priceOf(usage.model);
  const card = price.long && usage.inTokens > price.long.overInputTokens ? price.long : price;
  return (usage.inTokens * card.input + usage.outTokens * card.output) / 1_000_000;
}

export function totalCost(usages: readonly Usage[]): number {
  return usages.reduce((sum, usage) => sum + costOf(usage), 0);
}

export type BudgetState = 'ok' | 'warn' | 'stop';

/** ok below 80% of the cap, warn from 80%, stop once it's reached. A cap of 0 means no spending. */
export function budgetState(spentUsd: number, capUsd: number): BudgetState {
  if (spentUsd >= capUsd) return 'stop';
  return spentUsd >= capUsd * WARN_AT ? 'warn' : 'ok';
}

/** Today's date where you are, as YYYY-MM-DD: the budget rolls over at your local midnight (NET-10). */
export function localDay(time: number): string {
  const date = new Date(time);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** This month where you are, as YYYY-MM. */
export function localMonth(time: number): string {
  return localDay(time).slice(0, 7);
}

/** Dollars for display: cents, or a tenth of a cent below one cent. */
export function formatUsd(usd: number): string {
  if (usd > 0 && usd < 0.01) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

/**
 * A dollar amount typed into a budget field ("2", "2.50", "$3"): a number
 * from 0 to `max`, or the message to show (task 4.5).
 */
export function parseUsd(text: string, max: number): number | string {
  const trimmed = text.trim().replace(/^\$/, '');
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return 'Enter an amount in dollars, such as 1 or 2.50.';
  const value = Number(trimmed);
  if (value > max) return `At most $${max.toLocaleString('en-US')}.`;
  return value;
}
