import { describe, expect, it } from 'vitest';
import {
  parseUsd,
  PRICES,
  UNKNOWN_PRICE,
  budgetState,
  costOf,
  formatUsd,
  localDay,
  localMonth,
  priceOf,
  totalCost,
} from '../../../src/core/cost';

describe('prices (D-14)', () => {
  it('has the locked prices for the default models', () => {
    expect(PRICES['claude-haiku-5-5']).toMatchObject({ input: 0.1, output: 0.5 });
    expect(PRICES['claude-opus-5-5']).toEqual({ input: 4, output: 20 });
  });

  it('LTE-17: a LanguageTool check costs $0, whatever its size', () => {
    expect(priceOf('languagetool')).toEqual({ input: 0, output: 0 });
    expect(costOf({ model: 'languagetool', inTokens: 10_000_000, outTokens: 10_000_000 })).toBe(0);
    expect(
      totalCost([
        { model: 'languagetool', inTokens: 0, outTokens: 0 },
        { model: 'claude-haiku-5-5', inTokens: 50_000, outTokens: 0 },
      ]),
    ).toBeCloseTo(0.005);
  });

  it('prices dated IDs by their family and unknown models at the highest price', () => {
    expect(priceOf('claude-opus-5-5-20261101')).toBe(PRICES['claude-opus-5-5']);
    expect(priceOf('claude-opus-5-20260601')).toBe(PRICES['claude-opus-5']);
    expect(priceOf('some-new-model')).toBe(UNKNOWN_PRICE);
    expect(UNKNOWN_PRICE).toBe(PRICES['claude-fable-5-2']);
  });

  it('turns tokens into dollars, with the long-prompt rate card for Haiku', () => {
    expect(costOf({ model: 'claude-opus-5-5', inTokens: 1_000_000, outTokens: 0 })).toBe(4);
    expect(costOf({ model: 'claude-opus-5-5', inTokens: 1_000, outTokens: 500 })).toBeCloseTo(
      0.014,
    );
    expect(costOf({ model: 'claude-haiku-5-5', inTokens: 100_000, outTokens: 0 })).toBeCloseTo(
      0.01,
    );
    expect(costOf({ model: 'claude-haiku-5-5', inTokens: 100_001, outTokens: 0 })).toBeCloseTo(
      0.05,
    );
  });

  it('prices each billed attempt of a refusal fallback by its own model', () => {
    expect(
      totalCost([
        { model: 'claude-opus-5-5', inTokens: 1_000_000, outTokens: 0 },
        { model: 'claude-sonnet-5-5', inTokens: 1_000_000, outTokens: 0 },
      ]),
    ).toBe(6);
    expect(totalCost([])).toBe(0);
  });
});

describe('NET-07: budget state', () => {
  it('is ok below 80%, warn from 80% and stop at the cap', () => {
    expect(budgetState(0.79, 1)).toBe('ok');
    expect(budgetState(0.8, 1)).toBe('warn');
    expect(budgetState(1, 1)).toBe('stop');
    expect(budgetState(0, 0)).toBe('stop');
  });
});

describe('NET-10: local days', () => {
  it('rolls over at your local midnight', () => {
    const late = new Date(2026, 11, 7, 23, 59).getTime();
    expect(localDay(late)).toBe('2026-12-07');
    expect(localDay(late + 2 * 60_000)).toBe('2026-12-08');
    expect(localMonth(new Date(2026, 0, 31, 23, 59).getTime() + 60_000 * 2)).toBe('2026-02');
  });
});

describe('formatUsd', () => {
  it('shows cents, or a tenth of a cent for tiny amounts', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.004)).toBe('$0.004');
    expect(formatUsd(1.5)).toBe('$1.50');
  });
});

describe('parseUsd', () => {
  it('reads dollars and cents, with or without a $', () => {
    expect(parseUsd('2', 100)).toBe(2);
    expect(parseUsd(' 2.50 ', 100)).toBe(2.5);
    expect(parseUsd('$3', 100)).toBe(3);
    expect(parseUsd('0', 100)).toBe(0);
  });

  it('refuses anything else, and amounts over the maximum', () => {
    expect(parseUsd('', 100)).toBe('Enter an amount in dollars, such as 1 or 2.50.');
    expect(parseUsd('abc', 100)).toBe('Enter an amount in dollars, such as 1 or 2.50.');
    expect(parseUsd('-1', 100)).toBe('Enter an amount in dollars, such as 1 or 2.50.');
    expect(parseUsd('1.234', 100)).toBe('Enter an amount in dollars, such as 1 or 2.50.');
    expect(parseUsd('1e3', 100_000)).toBe('Enter an amount in dollars, such as 1 or 2.50.');
    expect(parseUsd('10001', 10_000)).toBe('At most $10,000.');
  });
});
