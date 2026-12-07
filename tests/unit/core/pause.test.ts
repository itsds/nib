import { describe, expect, it } from 'vitest';
import { isPaused, pauseEnd, pauseLabel, pauseState } from '../../../src/core/pause';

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

describe('pause in the popup', () => {
  const noon = new Date(2026, 11, 7, 12, 0).getTime();

  it('is off, paused or running', () => {
    expect(pauseState({ enabled: false, pausedUntil: null }, noon)).toBe('off');
    expect(pauseState({ enabled: true, pausedUntil: noon + 1 }, noon)).toBe('paused');
    expect(pauseState({ enabled: true, pausedUntil: noon }, noon)).toBe('running');
    expect(pauseState({ enabled: true, pausedUntil: null }, noon)).toBe('running');
  });

  it('says "until tomorrow" for a pause to midnight, else the time', () => {
    expect(pauseLabel(pauseEnd('tomorrow', noon), noon)).toBe('until tomorrow');
    // Some ICU versions put a narrow no-break space before PM.
    expect(pauseLabel(pauseEnd('hour', noon), noon, 'en-US').replace(/\s/g, ' ')).toBe(
      'until 1:00 PM',
    );
  });
});
