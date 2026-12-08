import { describe, expect, it } from 'vitest';
import { DIAGNOSTICS_KEY, createDiagnostics } from '../../../src/background/diagnostics';
import { createLogger } from '../../../src/shared/log';
import { memoryStorage } from '../../helpers/memory-storage';

function setup() {
  const mem = memoryStorage();
  const timers: (() => void)[] = [];
  const log = createLogger({ now: () => 5 });
  const diagnostics = createDiagnostics({
    log,
    area: mem.area,
    setTimer: (fn) => timers.push(fn),
  });
  const runTimers = async () => {
    for (const fn of timers.splice(0)) fn();
    await diagnostics.flush();
  };
  return { mem, log, diagnostics, timers, runTimers };
}

describe('diagnostics buffer across service worker restarts (task 4.7)', () => {
  it('EXT-01: a new worker puts the saved events back before its own, then saves them all', async () => {
    const { mem, log, diagnostics } = setup();
    await mem.area.set({
      [DIAGNOSTICS_KEY]: [{ t: 1, level: 'info', event: 'startup', meta: {} }],
    });
    log.info('diag', { kind: 'early', count: 1 });
    await diagnostics.load();
    expect(log.entries().map((e) => e.t)).toEqual([1, 5]);
    expect(mem.data.get(DIAGNOSTICS_KEY)).toHaveLength(2);
  });

  it('saves new events together, a moment after the first', async () => {
    const { mem, log, diagnostics, timers, runTimers } = setup();
    await diagnostics.load();
    log.info('startup');
    log.info('diag', { count: 2 });
    log.warn('engine.error', { code: 'TIMEOUT' });
    expect(timers).toHaveLength(1);
    expect(mem.data.get(DIAGNOSTICS_KEY)).toEqual([]);
    await runTimers();
    expect(mem.data.get(DIAGNOSTICS_KEY)).toHaveLength(3);
    log.clear();
    await runTimers();
    expect(mem.data.get(DIAGNOSTICS_KEY)).toEqual([]);
  });

  it('writes nothing before the saved events are back, so none are lost', async () => {
    const { mem, log, timers } = setup();
    await mem.area.set({
      [DIAGNOSTICS_KEY]: [{ t: 1, level: 'info', event: 'startup', meta: {} }],
    });
    log.info('diag');
    expect(timers).toHaveLength(0);
    expect(mem.data.get(DIAGNOSTICS_KEY)).toHaveLength(1);
  });

  it('starts from its own events when the saved ones cannot be read', async () => {
    const log = createLogger();
    const diagnostics = createDiagnostics({
      log,
      area: {
        get: () => Promise.reject(new Error('no')),
        set: () => Promise.reject(new Error('no')),
        remove: () => Promise.resolve(),
      },
      setTimer: () => undefined,
    });
    log.info('startup');
    await diagnostics.load();
    await diagnostics.load();
    expect(log.entries()).toHaveLength(1);
  });
});
