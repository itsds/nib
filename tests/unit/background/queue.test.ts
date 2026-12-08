import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKOFF, type CheckQueue, createCheckQueue } from '../../../src/background/queue';
import { NibError } from '../../../src/shared/errors';

/** A task the test finishes by hand. */
function deferred<T = string>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface Started {
  name: string;
  signal: AbortSignal;
  finish: (value?: string) => void;
  fail: (error: unknown) => void;
}

/** A queue whose tasks record when they start, and wait to be finished. */
function harness(options: Parameters<typeof createCheckQueue>[0] = {}) {
  const queue = createCheckQueue({ now: () => Date.now(), ...options });
  const started: Started[] = [];
  function submit(owner: string, field: string, name: string, signal?: AbortSignal) {
    const promise = queue.run({
      owner,
      field,
      ...(signal ? { signal } : {}),
      run: (taskSignal) => {
        const d = deferred();
        started.push({
          name,
          signal: taskSignal,
          finish: (value = name) => d.resolve(value),
          fail: d.reject,
        });
        taskSignal.addEventListener('abort', () => d.reject(new NibError('ABORTED')), {
          once: true,
        });
        return d.promise;
      },
    });
    // Tests read outcomes with `settled`; unhandled rejections would fail the run.
    const settled = promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, code: (error as NibError).code }),
    );
    return { promise, settled };
  }
  return { queue, started, submit };
}

const names = (started: Started[]) => started.map((s) => s.name);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('check queue', () => {
  it('runs a task and gives back its result', async () => {
    const { started, submit } = harness();
    const a = submit('tab:1', 'f1', 'a');
    expect(names(started)).toEqual(['a']);
    started[0]?.finish();
    expect(await a.settled).toEqual({ ok: true, value: 'a' });
  });

  it('runs at most 4 at once across every tab', async () => {
    const { queue, started, submit } = harness();
    for (let i = 0; i < 6; i++) submit(`tab:${i}`, `f${i}`, `t${i}`);
    expect(started).toHaveLength(4);
    expect(queue.state()).toMatchObject({ running: 4, waiting: 2 });
    started[0]?.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveLength(5);
  });

  it('TIM-05: one in flight and one waiting per field; the newest replaces the one waiting', async () => {
    const { started, submit } = harness();
    const first = submit('tab:1', 'f1', 'first');
    const second = submit('tab:1', 'f1', 'second');
    const third = submit('tab:1', 'f1', 'third');
    expect(names(started)).toEqual(['first']);
    expect(await second.settled).toEqual({ ok: false, code: 'ABORTED' });
    started[0]?.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(names(started)).toEqual(['first', 'third']);
    started[1]?.finish();
    expect(await first.settled).toMatchObject({ ok: true });
    expect(await third.settled).toMatchObject({ ok: true });
  });

  it("TIM-14: two tabs typing at once share the slots in turn; one busy tab can't starve the other", async () => {
    const { started, submit } = harness({ global: 1 });
    for (let i = 0; i < 4; i++) submit('tab:1', `a${i}`, `a${i}`);
    for (let i = 0; i < 2; i++) submit('tab:2', `b${i}`, `b${i}`);
    for (let n = 0; n < 6; n++) {
      started.at(-1)?.finish();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(names(started)).toEqual(['a0', 'b0', 'a1', 'b1', 'a2', 'a3']);
  });

  it('keeps to 30 checks a minute: a burst uses the bucket, then waits for it to refill', async () => {
    const { started, submit } = harness({ global: 100 });
    for (let i = 0; i < 32; i++) submit(`tab:${i}`, `f${i}`, `t${i}`);
    expect(started).toHaveLength(30);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(started).toHaveLength(30);
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toHaveLength(31);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(started).toHaveLength(32);
  });

  it('NET-03: after a 429 nothing is sent for a while; waiting and new checks fail at once', async () => {
    const { queue, started, submit } = harness({ global: 1 });
    submit('tab:1', 'f1', 'a');
    const waiting = submit('tab:2', 'f2', 'b');
    started[0]?.fail(new NibError('RATE_LIMITED'));
    expect(await waiting.settled).toEqual({ ok: false, code: 'RATE_LIMITED' });
    expect(queue.state().backoffUntil).toBe(Date.now() + BACKOFF.firstMs);
    expect(await submit('tab:3', 'f3', 'c').settled).toEqual({ ok: false, code: 'RATE_LIMITED' });
    expect(started).toHaveLength(1);

    // The pause doubles if the API still says 429, and resets after a success.
    await vi.advanceTimersByTimeAsync(BACKOFF.firstMs);
    submit('tab:1', 'f1', 'd');
    started[1]?.fail(new NibError('RATE_LIMITED'));
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.state().backoffUntil).toBe(Date.now() + BACKOFF.firstMs * 2);
    await vi.advanceTimersByTimeAsync(BACKOFF.firstMs * 2);
    const ok = submit('tab:1', 'f1', 'e');
    started[2]?.finish();
    expect(await ok.settled).toMatchObject({ ok: true });
    submit('tab:1', 'f1', 'f');
    started[3]?.fail(new NibError('RATE_LIMITED'));
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.state().backoffUntil).toBe(Date.now() + BACKOFF.firstMs);
  });

  it('NET-03: the pause never grows beyond 5 minutes', async () => {
    const { queue, started, submit } = harness();
    for (let i = 0; i < 8; i++) {
      submit('tab:1', 'f1', `t${i}`);
      started.at(-1)?.fail(new NibError('RATE_LIMITED'));
      await vi.advanceTimersByTimeAsync(0);
      expect(queue.state().backoffUntil - Date.now()).toBeLessThanOrEqual(BACKOFF.maxMs);
      await vi.advanceTimersByTimeAsync(BACKOFF.maxMs);
    }
    expect(queue.state().backoffUntil).toBeLessThanOrEqual(Date.now());
  });

  it('other errors pass through and the next task runs', async () => {
    const { started, submit } = harness({ global: 1 });
    const a = submit('tab:1', 'f1', 'a');
    const b = submit('tab:1', 'f2', 'b');
    started[0]?.fail(new NibError('OVERLOADED'));
    expect(await a.settled).toEqual({ ok: false, code: 'OVERLOADED' });
    await vi.advanceTimersByTimeAsync(0);
    started[1]?.finish();
    expect(await b.settled).toMatchObject({ ok: true });
  });

  it("TIM-09, FLD-13: cancelling a field stops its running and waiting checks, and no one else's", async () => {
    const { queue, started, submit } = harness({ global: 1 });
    const running = submit('tab:1', 'f1', 'running');
    const waiting = submit('tab:1', 'f1', 'waiting');
    const other = submit('tab:2', 'f2', 'other');
    expect(queue.cancel('f1')).toBe(2);
    expect(started[0]?.signal.aborted).toBe(true);
    expect(await running.settled).toEqual({ ok: false, code: 'ABORTED' });
    expect(await waiting.settled).toEqual({ ok: false, code: 'ABORTED' });
    await vi.advanceTimersByTimeAsync(0);
    expect(names(started)).toEqual(['running', 'other']);
    started[1]?.finish();
    expect(await other.settled).toMatchObject({ ok: true });
    expect(queue.cancel('nothing')).toBe(0);
  });

  it('a closed tab cancels all of its checks', async () => {
    const { queue, started, submit } = harness({ global: 1 });
    const a = submit('tab:1', 'f1', 'a');
    const b = submit('tab:1', 'f2', 'b');
    const c = submit('tab:2', 'f3', 'c');
    expect(queue.cancelOwner('tab:1')).toBe(2);
    expect(await a.settled).toMatchObject({ ok: false, code: 'ABORTED' });
    expect(await b.settled).toMatchObject({ ok: false, code: 'ABORTED' });
    await vi.advanceTimersByTimeAsync(0);
    started.at(-1)?.finish();
    expect(await c.settled).toMatchObject({ ok: true });
  });

  it("the caller's signal cancels a task while it waits or runs", async () => {
    const { started, submit } = harness({ global: 1 });
    const first = new AbortController();
    const second = new AbortController();
    const a = submit('tab:1', 'f1', 'a', first.signal);
    const b = submit('tab:2', 'f2', 'b', second.signal);
    second.abort();
    expect(await b.settled).toEqual({ ok: false, code: 'ABORTED' });
    first.abort();
    expect(started[0]?.signal.aborted).toBe(true);
    expect(await a.settled).toEqual({ ok: false, code: 'ABORTED' });
    const already = new AbortController();
    already.abort();
    expect(await submit('tab:3', 'f3', 'c', already.signal).settled).toEqual({
      ok: false,
      code: 'ABORTED',
    });
    expect(names(started)).toEqual(['a']);
  });

  it('uses real timers and the clock by default', async () => {
    vi.useRealTimers();
    const queue: CheckQueue = createCheckQueue({ perMinute: 1 });
    const first = await queue.run({ owner: 'o', field: 'f', run: () => Promise.resolve(1) });
    expect(first).toBe(1);
    expect(queue.state().tokens).toBeLessThan(1);
    const second = queue.run({ owner: 'o', field: 'f', run: () => Promise.resolve(2) });
    expect(queue.state().waiting).toBe(1);
    expect(queue.cancel('f')).toBe(1);
    await expect(second).rejects.toEqual(new NibError('ABORTED'));
  });
});
