import { describe, expect, it } from 'vitest';
import { type RecoveryCode, recoveryFor } from '../../../src/content/ui/Recovery';
import { ERROR_CODES, ERROR_INFO } from '../../../src/shared/errors';

const REWRITE = { canRetry: true, canOverride: false };
const LIVE = { canRetry: false, canOverride: false };

function labels(code: RecoveryCode, context = REWRITE): string[] {
  return recoveryFor(code, context).map((step) => step.label);
}

describe('recoveryFor (task 5.5)', () => {
  it('every error code has a message, and a way out unless there is nothing to do', () => {
    const none = new Set(['ABORTED', 'TOO_LARGE', 'UNSUPPORTED_PAGE']);
    for (const code of ERROR_CODES) {
      expect(ERROR_INFO[code].message.length, code).toBeGreaterThan(5);
      expect(labels(code).length > 0, code).toBe(!none.has(code));
    }
  });

  it('NET-01, NET-02: a missing or rejected key opens Options at the key', () => {
    expect(recoveryFor('NO_KEY', REWRITE)[0]).toEqual({
      kind: 'options',
      section: 'key',
      label: 'Add your key',
    });
    expect(recoveryFor('BAD_KEY', LIVE)).toEqual([
      { kind: 'options', section: 'key', label: 'Check your key' },
    ]);
  });

  it('a model problem opens Options at the models', () => {
    expect(labels('BAD_MODEL')).toEqual(['Check models', 'Retry']);
    expect(recoveryFor('BAD_REQUEST', LIVE)).toEqual([
      { kind: 'options', section: 'models', label: 'Check models' },
    ]);
  });

  it('NET-08: billing and permission problems link to the Anthropic Console', () => {
    expect(labels('BILLING')).toEqual(['Open Anthropic Console', 'Retry']);
    expect(labels('FORBIDDEN', LIVE)).toEqual(['Open Anthropic Console']);
  });

  it('NET-07, NET-12: a budget cap opens Options at the budget; Rewrite anyway only without the hard stop', () => {
    expect(labels('BUDGET_EXCEEDED')).toEqual(['Budget settings', 'Retry']);
    expect(labels('BUDGET_EXCEEDED', { canRetry: true, canOverride: true })).toEqual([
      'Budget settings',
      'Retry',
      'Rewrite anyway',
    ]);
    expect(labels('BUDGET_EXCEEDED', { canRetry: false, canOverride: true })).toEqual([
      'Budget settings',
    ]);
  });

  it('passing problems offer Retry in a rewrite; live checks try again on their own', () => {
    for (const code of [
      'OVERLOADED',
      'RATE_LIMITED',
      'NETWORK',
      'OFFLINE',
      'TIMEOUT',
      'REFUSED',
      'TRUNCATED',
      'BAD_RESPONSE',
      'UNKNOWN',
      'CONNECTION_LOST',
    ] as const) {
      expect(labels(code), code).toEqual(['Retry']);
      expect(labels(code, LIVE), code).toEqual([]);
    }
  });

  it('NET-09: text that is too long offers no Retry: the same text would fail again', () => {
    expect(labels('TOO_LARGE')).toEqual([]);
  });
});
