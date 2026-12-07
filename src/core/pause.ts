/**
 * Pause (docs/PLAN.md section 3.6, `pausedUntil`). Pure functions. Pausing
 * stops automatic work (the Badge now, live checks in Phase 3); a rewrite you
 * ask for still works. The timestamp is checked every time, so a pause ends
 * on its own (USR-05).
 */

export type PauseLength = 'hour' | 'tomorrow';

const HOUR_MS = 60 * 60 * 1000;

/** True while Nib is switched off globally or a pause hasn't ended yet. */
export function isPaused(
  state: { enabled: boolean; pausedUntil: number | null },
  now: number,
): boolean {
  return !state.enabled || (state.pausedUntil !== null && now < state.pausedUntil);
}

/** When a pause started `now` ends: in one hour, or at the next local midnight. */
export function pauseEnd(length: PauseLength, now: number): number {
  if (length === 'hour') return now + HOUR_MS;
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next.getTime();
}

export type PauseState = 'off' | 'paused' | 'running';

/** `off`: switched off in Options; `paused`: a pause hasn't ended; `running`: working. */
export function pauseState(
  state: { enabled: boolean; pausedUntil: number | null },
  now: number,
): PauseState {
  if (!state.enabled) return 'off';
  return isPaused(state, now) ? 'paused' : 'running';
}

/** "until tomorrow" for a pause that ends at (or after) the next midnight, else "until 3:45 PM". */
export function pauseLabel(until: number, now: number, locale?: string): string {
  if (until >= pauseEnd('tomorrow', now)) return 'until tomorrow';
  const time = new Date(until).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return `until ${time}`;
}
