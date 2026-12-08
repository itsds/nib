import { INFLIGHT_GLOBAL, RATE_LIMIT_CHECKS_PER_MINUTE } from '../shared/constants';
import { NibError } from '../shared/errors';

/**
 * The check queue (docs/PLAN.md sections 3.3 step 5 and 3.8; task 3.3).
 * Every live check goes through it, from every tab:
 *
 * - at most INFLIGHT_GLOBAL (4) requests in flight at once;
 * - a token bucket of RATE_LIMIT_CHECKS_PER_MINUTE (30): a burst can use the
 *   whole bucket, then requests wait for it to refill;
 * - per field, 1 in flight and 1 waiting: a newer request for the same field
 *   replaces the one waiting, which fails with ABORTED (TIM-05);
 * - waiting requests are started round-robin across owners (tabs), so one
 *   busy tab can't starve another (TIM-14);
 * - after the API says 429 (once the SDK's own retry also failed), nothing
 *   is sent for a while: waiting and new requests fail at once with
 *   RATE_LIMITED. The pause doubles each time, up to 5 minutes, and resets
 *   after a success (NET-03: no request storm).
 */

export interface QueueTask<T> {
  /** Who is asking: one per tab, for fairness. */
  owner: string;
  /** One per field (tab, frame and field key): 1 in flight + 1 waiting. */
  field: string;
  run: (signal: AbortSignal) => Promise<T>;
  /** Cancels the task while it waits or runs. */
  signal?: AbortSignal;
}

export interface QueueState {
  running: number;
  waiting: number;
  tokens: number;
  backoffUntil: number;
}

export interface CheckQueue {
  run<T>(task: QueueTask<T>): Promise<T>;
  /** Cancel everything for a field, waiting or running (TIM-09, FLD-13). Returns how many. */
  cancel(field: string): number;
  /** Cancel everything for an owner: its tab closed. */
  cancelOwner(owner: string): number;
  state(): QueueState;
}

export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface QueueOptions {
  global?: number;
  perMinute?: number;
  backoff?: { firstMs: number; maxMs: number };
  now?: () => number;
  timers?: Timers;
}

export const BACKOFF = { firstMs: 20_000, maxMs: 300_000 } as const;

interface Entry {
  owner: string;
  field: string;
  start: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  controller: AbortController;
  release: () => void;
}

const defaultTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createCheckQueue(options: QueueOptions = {}): CheckQueue {
  const global = options.global ?? INFLIGHT_GLOBAL;
  const capacity = options.perMinute ?? RATE_LIMIT_CHECKS_PER_MINUTE;
  const refillPerMs = capacity / 60_000;
  const backoff = options.backoff ?? BACKOFF;
  const now = options.now ?? Date.now;
  const timers = options.timers ?? defaultTimers;

  /** Waiting entries per owner, oldest first. Map order is the round-robin order. */
  const waiting = new Map<string, Entry[]>();
  const running = new Set<Entry>();
  let tokens = capacity;
  let refilledAt = now();
  let backoffUntil = 0;
  let backoffMs = 0;
  let wake: unknown = null;
  /** The owner served last; the next pick starts after it. */
  let lastOwner: string | null = null;

  function refill(): void {
    const t = now();
    tokens = Math.min(capacity, tokens + (t - refilledAt) * refillPerMs);
    refilledAt = t;
  }

  function remove(entry: Entry): boolean {
    const list = waiting.get(entry.owner);
    const at = list?.indexOf(entry) ?? -1;
    if (!list || at < 0) return false;
    list.splice(at, 1);
    if (list.length === 0) waiting.delete(entry.owner);
    return true;
  }

  function fieldRunning(field: string): boolean {
    for (const entry of running) if (entry.field === field) return true;
    return false;
  }

  /** The next entry to start: round-robin over owners, oldest first within one. */
  function pick(): Entry | null {
    const owners = [...waiting.keys()];
    if (owners.length === 0) return null;
    const after = lastOwner === null ? -1 : owners.indexOf(lastOwner);
    // Owners after the last one served first, then the rest from the start.
    const order = after < 0 ? owners : [...owners.slice(after + 1), ...owners.slice(0, after + 1)];
    for (const owner of order) {
      const entry = waiting.get(owner)?.find((e) => !fieldRunning(e.field));
      if (entry) return entry;
    }
    return null;
  }

  function schedule(ms: number): void {
    if (wake !== null) return;
    wake = timers.setTimeout(
      () => {
        wake = null;
        pump();
      },
      Math.max(1, Math.ceil(ms)),
    );
  }

  function failAll(code: 'RATE_LIMITED'): void {
    for (const list of [...waiting.values()]) {
      for (const entry of [...list]) {
        remove(entry);
        entry.release();
        entry.reject(new NibError(code));
      }
    }
  }

  function settle(entry: Entry, error: unknown): void {
    running.delete(entry);
    if (error instanceof NibError && error.code === 'RATE_LIMITED') {
      backoffMs = backoffMs === 0 ? backoff.firstMs : Math.min(backoff.maxMs, backoffMs * 2);
      backoffUntil = now() + backoffMs;
      failAll('RATE_LIMITED');
    } else if (error === undefined) {
      backoffMs = 0;
    }
    pump();
  }

  function pump(): void {
    while (running.size < global) {
      const entry = pick();
      if (!entry) return;
      refill();
      if (tokens < 1) {
        schedule((1 - tokens) / refillPerMs);
        return;
      }
      tokens -= 1;
      remove(entry);
      lastOwner = entry.owner;
      running.add(entry);
      entry.start(entry.controller.signal).then(
        (value) => {
          entry.release();
          entry.resolve(value);
          settle(entry, undefined);
        },
        (error: unknown) => {
          entry.release();
          entry.reject(error);
          settle(entry, error);
        },
      );
    }
  }

  function cancelWhere(match: (entry: Entry) => boolean): number {
    let count = 0;
    for (const list of [...waiting.values()]) {
      for (const entry of [...list]) {
        if (!match(entry)) continue;
        remove(entry);
        entry.release();
        entry.reject(new NibError('ABORTED'));
        count += 1;
      }
    }
    for (const entry of running) {
      if (!match(entry)) continue;
      // The task's own promise rejects with ABORTED once the request stops.
      entry.controller.abort();
      count += 1;
    }
    if (count > 0) pump();
    return count;
  }

  return {
    run<T>(task: QueueTask<T>): Promise<T> {
      if (task.signal?.aborted) return Promise.reject(new NibError('ABORTED'));
      if (now() < backoffUntil) return Promise.reject(new NibError('RATE_LIMITED'));
      return new Promise<T>((resolve, reject) => {
        const controller = new AbortController();
        const onAbort = () => {
          if (remove(entry)) {
            entry.release();
            reject(new NibError('ABORTED'));
            pump();
          } else {
            controller.abort();
          }
        };
        const entry: Entry = {
          owner: task.owner,
          field: task.field,
          start: task.run,
          resolve: resolve as (value: unknown) => void,
          reject,
          controller,
          release: () => task.signal?.removeEventListener('abort', onAbort),
        };
        task.signal?.addEventListener('abort', onAbort, { once: true });
        // 1 waiting per field: the newest replaces the one waiting (TIM-05).
        for (const list of [...waiting.values()]) {
          for (const old of list.filter((e) => e.field === task.field)) {
            remove(old);
            old.release();
            old.reject(new NibError('ABORTED'));
          }
        }
        const list = waiting.get(task.owner);
        if (list) list.push(entry);
        else waiting.set(task.owner, [entry]);
        pump();
      });
    },

    cancel(field) {
      return cancelWhere((entry) => entry.field === field);
    },

    cancelOwner(owner) {
      return cancelWhere((entry) => entry.owner === owner);
    },

    state() {
      refill();
      let count = 0;
      for (const list of waiting.values()) count += list.length;
      return { running: running.size, waiting: count, tokens, backoffUntil };
    },
  };
}
