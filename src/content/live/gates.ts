import type { Gate } from '../scheduler';

/**
 * The gates in front of every live check (docs/PLAN.md section 3.3, step 3;
 * task 3.1). Pure: the caller passes in what it knows, so the rules are unit
 * tested without a browser. The scheduler asks before every check, so a
 * pause that has ended lets checks run again by itself (USR-05).
 */

/** What a content script knows about live checking on this site (from `content.config`). */
export interface LiveConfig {
  /** Live checking is on for this site: it is enabled, and its `live` switch is on. */
  on: boolean;
  /** Nib is paused or switched off (`content.config` `paused`). */
  paused: boolean;
  /** When the pause ends; null with `paused` means switched off in Options. */
  pausedUntil: number | null;
  /** NET-01, NET-02: without a working key nothing is sent. */
  keyState: 'missing' | 'unknown' | 'valid' | 'invalid';
}

export interface GateInput {
  config: LiveConfig;
  /** `document.visibilityState === 'visible'` (TIM-10). */
  visible: boolean;
  /** `navigator.onLine` (NET-05). */
  online: boolean;
  /** The background said the budget is used up, until this time (NET-07). */
  budgetStopUntil: number;
  now: number;
}

/** True while a pause hasn't ended (USR-05). Switched off in Options counts as paused. */
export function pausedNow(
  config: Pick<LiveConfig, 'paused' | 'pausedUntil'>,
  now: number,
): boolean {
  if (!config.paused) return false;
  return config.pausedUntil === null || now < config.pausedUntil;
}

/** The first closed gate, or null when a check may be sent. */
export function closedGate(input: GateInput): Exclude<Gate, 'composing'> | null {
  const { config } = input;
  if (!config.on || config.keyState === 'missing' || config.keyState === 'invalid') return 'off';
  if (pausedNow(config, input.now)) return 'paused';
  if (!input.visible) return 'hidden';
  if (!input.online) return 'offline';
  if (input.now < input.budgetStopUntil) return 'budget';
  return null;
}
