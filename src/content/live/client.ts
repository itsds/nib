import { CHECK_TIMEOUT_MS } from '../../shared/constants';
import { NibError } from '../../shared/errors';
import {
  type CheckResultMessage,
  type RequestOf,
  type SendFn,
  sendRequest,
} from '../../shared/messages';

/**
 * How a content script asks for a live check (task 3.3). The reply carries
 * the result. If the service worker restarts mid-request, Chrome closes the
 * channel (`UNKNOWN`) or no reply ever comes (`TIMEOUT` here): the request is
 * sent once more, then given up until the next pause (TIM-13).
 */

/**
 * Longer than the background's own limit: a request may wait in the queue,
 * and the SDK retries a timed-out request once (15 s each).
 */
export const CHECK_REPLY_TIMEOUT_MS = CHECK_TIMEOUT_MS * 3;

export interface CheckClientOptions {
  send?: SendFn;
  timeoutMs?: number;
  /** Retries after a lost reply (TIM-13). */
  retries?: number;
  signal?: AbortSignal;
}

/** No reply within the time: the worker may have restarted (TIM-13). Not the API's own TIMEOUT. */
class NoReply extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new NoReply()), ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new NibError('ABORTED'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new NibError('UNKNOWN'));
      },
    );
  });
}

/**
 * A reply that never came: no answer in time, or a closed channel (UNKNOWN).
 * The background's own errors, a TIMEOUT from the API included, are final
 * here: the next pause tries again (NET-06).
 */
function lostReply(error: unknown): boolean {
  return error instanceof NoReply || (error instanceof NibError && error.code === 'UNKNOWN');
}

export async function requestCheck(
  request: RequestOf<'check.request'>,
  options: CheckClientOptions = {},
): Promise<CheckResultMessage> {
  const timeoutMs = options.timeoutMs ?? CHECK_REPLY_TIMEOUT_MS;
  const retries = options.retries ?? 1;
  for (let attempt = 0; ; attempt += 1) {
    if (options.signal?.aborted) throw new NibError('ABORTED');
    try {
      return await withTimeout(sendRequest(request, options.send), timeoutMs, options.signal);
    } catch (error) {
      if (attempt < retries && lostReply(error) && !options.signal?.aborted) continue;
      throw error instanceof NoReply ? new NibError('TIMEOUT') : error;
    }
  }
}

/** Stop a field's checks in the background: waiting ones never start, a running one is aborted. */
export async function cancelChecks(fieldKey: string, send?: SendFn): Promise<void> {
  try {
    await sendRequest({ type: 'check.cancel', fieldKey }, send);
  } catch {
    // Nothing to cancel, or the worker is gone: either way nothing is running.
  }
}
