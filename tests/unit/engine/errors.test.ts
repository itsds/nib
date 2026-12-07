import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { ClaudeEngine } from '../../../src/engine/claude';
import { toErrorCode } from '../../../src/engine/errors';
import { NibError, type ErrorCode } from '../../../src/shared/errors';
import { apiError, fakeFetch, okMessage, type Responder } from '../../helpers/fake-fetch';

const models = { check: 'claude-haiku-5-5', rewrite: 'claude-haiku-5-5' };

/** Run a real SDK request (through ClaudeEngine.testKey) against a fake response. */
async function codeFor(responder: Responder, online = true): Promise<ErrorCode | 'ok'> {
  const engine = new ClaudeEngine({ fetch: fakeFetch(responder), isOnline: () => online });
  const result = await engine.testKey({ apiKey: 'sk-ant-api03-test', models });
  return result.ok ? 'ok' : result.code;
}

describe('SDK errors -> Nib codes (real SDK, fake responses)', () => {
  it('NET-02: an invalid or revoked key (401) is BAD_KEY', async () => {
    expect(await codeFor(() => apiError(401, 'authentication_error'))).toBe('BAD_KEY');
  });

  it('NET-08: a billing problem (402) is BILLING', async () => {
    expect(await codeFor(() => apiError(402, 'billing_error'))).toBe('BILLING');
  });

  it('NET-08: the Console spend limit (429 enforced_spend_limit_reached) is BILLING, not a rate limit', async () => {
    expect(
      await codeFor(() => apiError(429, 'rate_limit_error', 'enforced_spend_limit_reached')),
    ).toBe('BILLING');
  });

  it('NET-11: a proxy, VPN or firewall blocking api.anthropic.com is NETWORK', async () => {
    expect(
      await codeFor(() => {
        throw new TypeError('Failed to fetch');
      }),
    ).toBe('NETWORK');
  });

  it('NET-05: the same failure while offline is OFFLINE', async () => {
    expect(
      await codeFor(() => {
        throw new TypeError('Failed to fetch');
      }, false),
    ).toBe('OFFLINE');
  });

  it('LLM-09: an unknown or retired model ID (404) is BAD_MODEL', async () => {
    expect(await codeFor(() => apiError(404, 'not_found_error'))).toBe('BAD_MODEL');
  });

  it.each([
    [400, 'invalid_request_error', 'BAD_REQUEST'],
    [403, 'permission_error', 'FORBIDDEN'],
    [408, 'timeout_error', 'TIMEOUT'],
    [413, 'request_too_large', 'TOO_LARGE'],
    [429, 'rate_limit_error', 'RATE_LIMITED'],
    [500, 'api_error', 'OVERLOADED'],
    [503, 'api_error', 'OVERLOADED'],
    [504, 'timeout_error', 'TIMEOUT'],
    [529, 'overloaded_error', 'OVERLOADED'],
  ] as const)('HTTP %i (%s) is %s', async (status, type, code) => {
    expect(await codeFor(() => apiError(status, type))).toBe(code);
  });

  it('a successful response is not an error', async () => {
    expect(await codeFor(() => okMessage())).toBe('ok');
  });
});

describe('toErrorCode', () => {
  it('keeps a NibError code', () => {
    expect(toErrorCode(new NibError('BUDGET_EXCEEDED'))).toBe('BUDGET_EXCEEDED');
  });

  it('maps connection-level SDK errors', () => {
    expect(toErrorCode(new Anthropic.APIConnectionTimeoutError())).toBe('TIMEOUT');
    expect(toErrorCode(new Anthropic.APIUserAbortError())).toBe('ABORTED');
    expect(toErrorCode(new Anthropic.APIConnectionError({ message: 'x' }), true)).toBe('NETWORK');
    expect(toErrorCode(new Anthropic.APIConnectionError({ message: 'x' }), false)).toBe('OFFLINE');
  });

  it('maps errors raised inside a stream (no status) by their type', () => {
    const streamError = (type: string) =>
      new Anthropic.APIError(
        undefined,
        { type: 'error', error: { type, message: 'm' } },
        'm',
        undefined,
        type as never,
      );
    expect(toErrorCode(streamError('billing_error'))).toBe('BILLING');
    expect(toErrorCode(streamError('authentication_error'))).toBe('BAD_KEY');
    expect(toErrorCode(streamError('permission_error'))).toBe('FORBIDDEN');
    expect(toErrorCode(streamError('not_found_error'))).toBe('BAD_MODEL');
    expect(toErrorCode(streamError('rate_limit_error'))).toBe('RATE_LIMITED');
    expect(toErrorCode(streamError('timeout_error'))).toBe('TIMEOUT');
    expect(toErrorCode(streamError('overloaded_error'))).toBe('OVERLOADED');
    expect(toErrorCode(streamError('api_error'))).toBe('OVERLOADED');
    expect(toErrorCode(streamError('invalid_request_error'))).toBe('BAD_REQUEST');
    expect(toErrorCode(streamError('conflict_error'))).toBe('UNKNOWN');
  });

  it('maps a bare 402 without a type to BILLING', () => {
    expect(toErrorCode(new Anthropic.APIError(402, undefined, 'm', undefined))).toBe('BILLING');
  });

  it('maps an abort outside the SDK to ABORTED, anything else to UNKNOWN', () => {
    expect(toErrorCode(new DOMException('stop', 'AbortError'))).toBe('ABORTED');
    expect(toErrorCode(new DOMException('x', 'NotFoundError'))).toBe('UNKNOWN');
    expect(toErrorCode(new Error('boom'))).toBe('UNKNOWN');
    expect(toErrorCode('a string')).toBe('UNKNOWN');
  });
});
