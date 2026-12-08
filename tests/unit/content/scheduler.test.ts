import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Gate, ParagraphVersions, createScheduler } from '../../../src/content/scheduler';
import { DEBOUNCE_MS } from '../../../src/shared/constants';

interface Harness {
  scheduler: ReturnType<typeof createScheduler>;
  runs: { ticket: number; signal: AbortSignal; finish: () => void; fail: () => void }[];
  gate: { value: Gate | null };
}

function harness(debounce = DEBOUNCE_MS): Harness {
  const runs: Harness['runs'] = [];
  const gate: Harness['gate'] = { value: null };
  const scheduler = createScheduler({
    debounceMs: () => debounce,
    blocked: () => gate.value,
    run: (ticket, signal) =>
      new Promise<void>((resolve, reject) => {
        runs.push({ ticket, signal, finish: resolve, fail: () => reject(new Error('x')) });
      }),
  });
  return { scheduler, runs, gate };
}

/** Let promise callbacks run. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Scheduler', () => {
  it('TIM-05: fast typing restarts the debounce; one check runs after the pause', async () => {
    const { scheduler, runs } = harness();
    for (let i = 0; i < 10; i += 1) {
      scheduler.edited();
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100);
    }
    expect(runs).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(runs.map((r) => r.ticket)).toEqual([1]);
    expect(scheduler.state()).toMatchObject({ pending: false, running: true });
  });

  it('TIM-05: at most one check in flight and one queued; the queued one runs after it', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(runs).toHaveLength(1);
    // Three more pauses while the first check runs: they collapse into one queued check.
    for (let i = 0; i < 3; i += 1) {
      scheduler.edited();
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    }
    expect(runs).toHaveLength(1);
    expect(scheduler.state()).toMatchObject({ running: true, queued: true });
    runs[0]?.finish();
    await settle();
    expect(runs.map((r) => r.ticket)).toEqual([1, 2]);
    runs[1]?.finish();
    await settle();
    expect(runs).toHaveLength(2);
    expect(scheduler.state()).toMatchObject({ running: false, queued: false, pending: false });
  });

  it('a failed check does not stop the next one', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    runs[0]?.fail();
    await settle();
    expect(runs).toHaveLength(2);
  });

  it('TIM-04: nothing runs while you compose with an IME; compositionend counts as the edit', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS / 2);
    scheduler.edited(true);
    expect(scheduler.state()).toMatchObject({ pending: true, blocked: 'composing' });
    await vi.advanceTimersByTimeAsync(10 * DEBOUNCE_MS);
    scheduler.flush();
    scheduler.resume();
    scheduler.request(0);
    expect(runs).toHaveLength(0);
    // compositionend: an ordinary edit, debounced again.
    scheduler.edited(false);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(runs).toHaveLength(1);
  });

  it('TIM-10, NET-05, USR-05, NET-07: a closed gate keeps the edit pending until it opens', async () => {
    for (const closed of ['hidden', 'offline', 'paused', 'budget', 'off'] as const) {
      const { scheduler, runs, gate } = harness();
      gate.value = closed;
      scheduler.edited();
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 5);
      expect(runs, closed).toHaveLength(0);
      expect(scheduler.state(), closed).toMatchObject({ pending: true, blocked: closed });
      scheduler.resume();
      expect(runs, closed).toHaveLength(0);
      gate.value = null;
      scheduler.resume();
      expect(runs, closed).toHaveLength(1);
      expect(scheduler.state().blocked, closed).toBeNull();
    }
  });

  it('TIM-10: resume() with nothing pending sends nothing', async () => {
    const { scheduler, runs } = harness();
    scheduler.resume();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 2);
    expect(runs).toHaveLength(0);
  });

  it('resume() does not jump a debounce that is still running', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    scheduler.resume();
    expect(runs).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(runs).toHaveLength(1);
  });

  it('flush on blur: leaving the field runs the pending check at once', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(100);
    scheduler.flush();
    expect(runs).toHaveLength(1);
    expect(scheduler.state().waiting).toBe(false);
    // Nothing pending: a second blur sends nothing.
    scheduler.flush();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(runs).toHaveLength(1);
  });

  it('request(): a first focus checks after the delay, a new setting at once', async () => {
    const { scheduler, runs } = harness();
    scheduler.request();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
    expect(runs).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toHaveLength(1);
    runs[0]?.finish();
    await settle();
    scheduler.request(0);
    expect(runs).toHaveLength(2);
  });

  it('request() keeps a debounce that is already running', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 10);
    scheduler.request(5 * DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(10);
    expect(runs).toHaveLength(1);
  });

  it('TIM-09, FLD-13: cancel() aborts the running check and forgets what was pending', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    scheduler.edited();
    scheduler.cancel();
    expect(runs[0]?.signal.aborted).toBe(true);
    runs[0]?.finish();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 3);
    expect(runs).toHaveLength(1);
    expect(scheduler.state()).toMatchObject({ pending: false, running: false, queued: false });
  });

  it('destroy() stops for good', async () => {
    const { scheduler, runs } = harness();
    scheduler.edited();
    scheduler.destroy();
    scheduler.edited();
    scheduler.request(0);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 3);
    expect(runs).toHaveLength(0);
    expect(scheduler.state().pending).toBe(false);
  });

  it('reads the debounce setting at every edit', async () => {
    let debounce = 400;
    const runs: number[] = [];
    const scheduler = createScheduler({
      debounceMs: () => debounce,
      blocked: () => null,
      run: (ticket) => {
        runs.push(ticket);
        return Promise.resolve();
      },
    });
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(400);
    expect(runs).toHaveLength(1);
    debounce = 2_000;
    scheduler.edited();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(runs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runs).toHaveLength(2);
  });
});

describe('ParagraphVersions', () => {
  it('TIM-16: a fix accepted while a check runs wins over that check, in that paragraph only', () => {
    const versions = new ParagraphVersions();
    versions.accepted(['p1'], 3);
    expect(versions.current('p1', 2)).toBe(false);
    expect(versions.current('p1', 3)).toBe(false);
    expect(versions.current('p1', 4)).toBe(true);
    expect(versions.current('p2', 3)).toBe(true);
    // A later accept never makes an older ticket current again.
    versions.accepted(['p1'], 1);
    expect(versions.current('p1', 3)).toBe(false);
    expect(versions.size).toBe(1);
    versions.settle();
    expect(versions.current('p1', 1)).toBe(true);
    expect(versions.size).toBe(0);
  });
});
