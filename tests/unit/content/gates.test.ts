import { describe, expect, it } from 'vitest';
import { type GateInput, closedGate, pausedNow } from '../../../src/content/live/gates';

const NOW = 1_800_000_000_000;

function input(patch: Partial<GateInput> = {}, config: Partial<GateInput['config']> = {}) {
  return {
    config: { on: true, paused: false, pausedUntil: null, keyState: 'valid' as const, ...config },
    visible: true,
    online: true,
    budgetStopUntil: 0,
    now: NOW,
    ...patch,
  };
}

describe('live check gates', () => {
  it('open when the site is on, the key works and nothing else stops checks', () => {
    expect(closedGate(input())).toBeNull();
    // A key that was saved but not tested yet may be used.
    expect(closedGate(input({}, { keyState: 'unknown' }))).toBeNull();
  });

  it('PRV-01, NET-01, NET-02: off when live checking is off here or there is no working key', () => {
    expect(closedGate(input({}, { on: false }))).toBe('off');
    expect(closedGate(input({}, { keyState: 'missing' }))).toBe('off');
    expect(closedGate(input({}, { keyState: 'invalid' }))).toBe('off');
  });

  it('USR-05: a pause stops checks and ends on its own; switched off stays off', () => {
    const paused = { paused: true, pausedUntil: NOW + 60_000 };
    expect(closedGate(input({}, paused))).toBe('paused');
    expect(closedGate(input({ now: NOW + 60_000 }, paused))).toBeNull();
    expect(pausedNow({ paused: true, pausedUntil: null }, NOW + 1e9)).toBe(true);
    expect(pausedNow({ paused: false, pausedUntil: NOW + 1 }, NOW)).toBe(false);
  });

  it('TIM-10: a hidden tab sends nothing', () => {
    expect(closedGate(input({ visible: false }))).toBe('hidden');
  });

  it('NET-05: offline sends nothing', () => {
    expect(closedGate(input({ online: false }))).toBe('offline');
  });

  it('NET-07: a used-up budget stops checks until the time the background gave', () => {
    expect(closedGate(input({ budgetStopUntil: NOW + 1 }))).toBe('budget');
    expect(closedGate(input({ budgetStopUntil: NOW }))).toBeNull();
  });

  it('LTE-01: LanguageTool needs no key: a missing or rejected key closes no gate', () => {
    for (const keyState of ['missing', 'invalid'] as const) {
      expect(closedGate(input({}, { keyState, needsKey: false }))).toBeNull();
    }
    // The site's own switch still counts.
    expect(closedGate(input({}, { on: false, needsKey: false }))).toBe('off');
  });

  it("LTE-17: a Claude budget cap doesn't stop LanguageTool", () => {
    expect(closedGate(input({ budgetStopUntil: NOW + 1 }, { needsKey: false }))).toBeNull();
  });

  it('LTE-18: offline, a LanguageTool server on this computer keeps checking; one elsewhere waits', () => {
    expect(
      closedGate(input({ online: false }, { needsKey: false, needsNetwork: false })),
    ).toBeNull();
    expect(closedGate(input({ online: false }, { needsKey: false, needsNetwork: true }))).toBe(
      'offline',
    );
  });
});
