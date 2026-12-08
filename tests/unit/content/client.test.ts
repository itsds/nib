import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_REPLY_TIMEOUT_MS,
  cancelChecks,
  requestCheck,
} from '../../../src/content/live/client';
import { NibError } from '../../../src/shared/errors';
import type { RequestOf, SendFn } from '../../../src/shared/messages';

const request: RequestOf<'check.request'> = {
  type: 'check.request',
  reqId: 'r1',
  fieldKey: 'f1',
  site: 'https://claude.ai',
  formality: 'casual',
  paragraphs: [{ id: 'u1', text: 'Their going home now.' }],
};

const REPLY = { ok: true, data: { results: [{ id: 'u1', issues: [] }] } };

afterEach(() => {
  vi.useRealTimers();
});

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as NibError).code;
  }
  return 'no error';
}

describe('requestCheck', () => {
  it('sends the request and returns the validated reply', async () => {
    const send = vi.fn<SendFn>(() => Promise.resolve(REPLY));
    expect(await requestCheck(request, { send })).toEqual(REPLY.data);
    expect(send).toHaveBeenCalledWith(request);
  });

  it('TIM-13: a service worker restart closes the channel: the check is sent once more', async () => {
    const send = vi
      .fn<SendFn>()
      .mockRejectedValueOnce(new Error('The message port closed before a response was received.'))
      .mockResolvedValueOnce(REPLY);
    expect(await requestCheck(request, { send })).toEqual(REPLY.data);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('TIM-13: no reply at all times out, then is retried once, then given up', async () => {
    vi.useFakeTimers();
    const send = vi.fn<SendFn>(() => new Promise(() => undefined));
    const result = code(requestCheck(request, { send }));
    await vi.advanceTimersByTimeAsync(CHECK_REPLY_TIMEOUT_MS);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(CHECK_REPLY_TIMEOUT_MS);
    expect(await result).toBe('TIMEOUT');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("the background's own errors are not retried here (NET-06: the next pause retries)", async () => {
    for (const failure of ['TIMEOUT', 'RATE_LIMITED', 'BUDGET_EXCEEDED', 'OFFLINE']) {
      const send = vi.fn<SendFn>(() => Promise.resolve({ ok: false, code: failure }));
      expect(await code(requestCheck(request, { send }))).toBe(failure);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it('TIM-09: a cancelled request stops waiting at once and is not retried', async () => {
    const controller = new AbortController();
    const send = vi.fn<SendFn>(() => new Promise(() => undefined));
    const result = code(requestCheck(request, { send, signal: controller.signal }));
    controller.abort();
    expect(await result).toBe('ABORTED');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await code(requestCheck(request, { send, signal: controller.signal }))).toBe('ABORTED');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a malformed reply is BAD_RESPONSE', async () => {
    const send = vi.fn<SendFn>(() => Promise.resolve({ ok: true, data: { accepted: true } }));
    expect(await code(requestCheck(request, { send }))).toBe('BAD_RESPONSE');
  });
});

describe('cancelChecks', () => {
  it('sends check.cancel and never throws', async () => {
    const send = vi.fn<SendFn>(() => Promise.resolve({ ok: true, data: { cancelled: 1 } }));
    await cancelChecks('f1', send);
    expect(send).toHaveBeenCalledWith({ type: 'check.cancel', fieldKey: 'f1' });
    await expect(cancelChecks('f1', () => Promise.reject(new NibError('UNKNOWN')))).resolves.toBe(
      undefined,
    );
  });
});
