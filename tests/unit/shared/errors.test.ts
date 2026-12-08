import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_INFO, NibError, isErrorCode } from '../../../src/shared/errors';

describe('error codes', () => {
  it('every code has a user-facing message and a recovery action', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_INFO[code].message.length, code).toBeGreaterThan(5);
      expect(ERROR_INFO[code].action, code).toBeTruthy();
    }
    expect(Object.keys(ERROR_INFO).sort()).toEqual([...ERROR_CODES].sort());
  });

  it('includes every code from PLAN 3.5', () => {
    for (const code of [
      'NO_KEY',
      'BAD_KEY',
      'RATE_LIMITED',
      'OVERLOADED',
      'OFFLINE',
      'TIMEOUT',
      'BUDGET_EXCEEDED',
      'REFUSED',
      'TRUNCATED',
      'BAD_RESPONSE',
      'TOO_LARGE',
      'BILLING',
      'UNSUPPORTED_PAGE',
      'UNKNOWN',
    ]) {
      expect(isErrorCode(code), code).toBe(true);
    }
    expect(isErrorCode('NOPE')).toBe(false);
    expect(isErrorCode(3)).toBe(false);
  });

  it('NET-01: no key says "Add your API key"', () => {
    expect(ERROR_INFO.NO_KEY.message).toContain('Add your API key');
  });

  it('NET-08: a billing problem points to the Anthropic Console billing', () => {
    expect(ERROR_INFO.BILLING.message).toContain('Anthropic Console billing');
    expect(ERROR_INFO.BILLING.action).toBe('open-console');
  });

  it('NET-11: a blocked connection gives a VPN, proxy or firewall hint', () => {
    expect(ERROR_INFO.NETWORK.message).toMatch(/VPN, proxy or firewall/);
    expect(ERROR_INFO.NETWORK.message).toContain('api.anthropic.com');
  });

  it('NET-09: text that is too large asks you to select a smaller part', () => {
    expect(ERROR_INFO.TOO_LARGE.message).toBe('This text is too long. Select a smaller part.');
    expect(ERROR_INFO.TOO_LARGE.action).toBe('select-less');
  });

  it('NibError carries only a code (never user text)', () => {
    const error = new NibError('BAD_MODEL', 'rewrite');
    expect(error.message).toBe('BAD_MODEL');
    expect(error.field).toBe('rewrite');
    expect(new NibError('OFFLINE').field).toBeNull();
    expect(error.name).toBe('NibError');
  });
});
