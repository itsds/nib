/**
 * Limits and tuning constants (docs/PLAN.md section 3.8). Change values here,
 * never inline them elsewhere.
 */

export const DEBOUNCE_MS = 800;
export const DEBOUNCE_MIN_MS = 400;
export const DEBOUNCE_MAX_MS = 2_000;

/** Per paragraph: fewer words or characters than this is never sent. */
export const MIN_TEXT_TO_CHECK = { words: 3, chars: 12 } as const;

export const MAX_PARAGRAPH_CHARS = 2_000;
export const MAX_BATCH = { paragraphs: 8, chars: 6_000 } as const;
export const MAX_FIELD_CHARS_LIVE = 50_000;
export const MAX_REWRITE_CHARS = 20_000;

export const INFLIGHT_PER_FIELD = { inFlight: 1, queued: 1 } as const;
export const INFLIGHT_GLOBAL = 4;
export const RATE_LIMIT_CHECKS_PER_MINUTE = 30;
/**
 * LanguageTool's queue (Phase 6c): a server you run costs nothing per check,
 * so it may take more; the per-field rules are the same.
 */
export const LT_CHECKS_PER_MINUTE = 120;

export const CHECK_TIMEOUT_MS = 15_000;
export const REWRITE_TIMEOUT_MS = 90_000;
/** A rewrite stream with no new delta for this long is treated as timed out. */
export const REWRITE_IDLE_TIMEOUT_MS = 30_000;
/** How often an open rewrite Port pings the background (EXT-01: Chrome stops idle workers after 30 s). */
export const PORT_KEEPALIVE_MS = 20_000;
/** The Options page "Test" request. */
export const TEST_KEY_TIMEOUT_MS = 15_000;
/**
 * A LanguageTool check or Test (Phase 6c, LTE-05). A server on your computer
 * answers in well under a second; one that is starting or overloaded gets
 * this long before the check fails with LT_TIMEOUT.
 */
export const LT_TIMEOUT_MS = 10_000;

export const CACHE_ENTRIES = 1_000;
export const MAX_ISSUES_RENDERED = 100;
export const MAX_ISSUES_PER_PARAGRAPH = 15;

export const HOVER_OPEN_MS = 250;
export const HOVER_CLOSE_MS = 300;
/**
 * After Enter, a click or a route change, live fields are read again at these
 * delays: a chat app may clear the box from script, with no event (TIM-09).
 */
export const CLEAR_SWEEP_MS = [0, 250, 1_000, 3_000] as const;
export const DISMISS_TTL_DAYS = 30;
/** Dismissals kept at most; the oldest go first (task 3.10). */
export const MAX_DISMISSED = 5_000;

export const BUDGET_DEFAULTS = { dailyUsd: 1, monthlyUsd: 10, warnAt: 0.8 } as const;

export const MAX_DICTIONARY_ENTRIES = 5_000;
/** A dictionary entry is a word or short phrase: one line, at most this long. */
export const MAX_DICTIONARY_WORD = 64;
export const MAX_STYLE_PROFILE_CHARS = 1_500;

/** Diagnostics keep the most recent events in memory (PLAN 4.7). */
export const LOG_BUFFER_SIZE = 200;

export const DEFAULT_MODELS = { check: 'claude-haiku-5-5', rewrite: 'claude-opus-5-5' } as const;

/** Keys in chrome.storage.local that hold no secrets. The API key's storage key is private to src/background/secrets.ts. */
export const STORAGE_KEYS = {
  settings: 'nib.settings',
  keyStatus: 'nib.keyStatus',
  /** Spend, token and suggestion counts per local day and month (src/shared/usage.ts). Numbers only, never text (PRV-04). */
  usage: 'nib.usage',
  /** Dismissed suggestions: hashes and times, never text (task 3.10). */
  dismissed: 'nib.dismissed',
} as const;

export const CONSOLE_URL = 'https://platform.claude.com/';

/** The Options page's sections, by their element id: `options.html#budget` opens at one (task 5.5). */
export const OPTIONS_SECTIONS = [
  'key',
  'sites',
  'dictionary',
  'writing',
  'checking',
  'engine',
  'budget',
  'usage',
  'models',
  'shortcuts',
  'desktop',
  'transfer',
  'diagnostics',
] as const;
export type OptionsSection = (typeof OPTIONS_SECTIONS)[number];
