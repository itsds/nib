import { describe, expect, it } from 'vitest';
import { isPaused, pauseEnd } from '../../../src/core/pause';

describe('pause', () => {
  const now = new Date(2026, 11, 7, 15, 30).getTime();

  it('USR-05: a pause for 1 hour ends on its own an hour later', () => {
    const until = pauseEnd('hour', now);
    expect(until - now).toBe(60 * 60 * 1000);
    expect(isPaused({ enabled: true, pausedUntil: until }, now + 59 * 60 * 1000)).toBe(true);
    expect(isPaused({ enabled: true, pausedUntil: until }, until)).toBe(false);
  });

  it('USR-05: "until tomorrow" ends at the next local midnight', () => {
    const until = pauseEnd('tomorrow', now);
    expect(new Date(until)).toEqual(new Date(2026, 11, 8, 0, 0, 0, 0));
    expect(isPaused({ enabled: true, pausedUntil: until }, until - 1)).toBe(true);
  });

  it('is not paused without a timestamp, and always paused when Nib is switched off', () => {
    expect(isPaused({ enabled: true, pausedUntil: null }, now)).toBe(false);
    expect(isPaused({ enabled: false, pausedUntil: null }, now)).toBe(true);
  });
});
