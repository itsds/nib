/**
 * Nib error codes (docs/PLAN.md section 3.5). Every code has a user-facing
 * message and a recovery action. The background maps API and SDK failures to
 * these codes in src/engine/errors.ts; the UI only ever shows these messages,
 * never raw API text.
 */
export const ERROR_CODES = [
  'NO_KEY',
  'BAD_KEY',
  'BAD_MODEL',
  'FORBIDDEN',
  'RATE_LIMITED',
  'OVERLOADED',
  'OFFLINE',
  'NETWORK',
  'TIMEOUT',
  'ABORTED',
  'BUDGET_EXCEEDED',
  'REFUSED',
  'TRUNCATED',
  'BAD_RESPONSE',
  'BAD_REQUEST',
  'TOO_LARGE',
  'BILLING',
  'UNSUPPORTED_PAGE',
  'LT_UNREACHABLE',
  'LT_BAD_URL',
  'LT_TIMEOUT',
  'LT_BAD_RESPONSE',
  'LT_SERVER_ERROR',
  'LT_NO_ACCESS',
  'UNKNOWN',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** Which model setting an error is about, when it is about one. */
export type ModelField = 'check' | 'rewrite';

export type RecoveryAction =
  | 'add-key'
  | 'fix-key'
  | 'fix-model'
  | 'open-console'
  | 'check-connection'
  | 'retry'
  | 'wait'
  | 'raise-budget'
  | 'select-less'
  | 'use-scratchpad'
  | 'fix-languagetool'
  | 'none';

export interface ErrorInfo {
  /** Plain words, shown as text (never as HTML). */
  readonly message: string;
  readonly action: RecoveryAction;
}

export const ERROR_INFO: Readonly<Record<ErrorCode, ErrorInfo>> = {
  NO_KEY: { message: 'Add your API key to start using Nib.', action: 'add-key' },
  BAD_KEY: {
    message: 'Anthropic rejected this API key. It may be mistyped, revoked or deleted.',
    action: 'fix-key',
  },
  BAD_MODEL: {
    message: "This model wasn't found, or your Anthropic account can't use it.",
    action: 'fix-model',
  },
  FORBIDDEN: {
    message: "This key isn't allowed to do that. Check its workspace and permissions.",
    action: 'open-console',
  },
  RATE_LIMITED: {
    message: 'Too many requests right now. Nib will slow down; try again in a moment.',
    action: 'wait',
  },
  OVERLOADED: {
    message: 'Claude is busy or having trouble right now. Try again in a moment.',
    action: 'retry',
  },
  OFFLINE: {
    message: "You're offline. Nib will resume when your connection is back.",
    action: 'check-connection',
  },
  NETWORK: {
    message:
      "Couldn't reach api.anthropic.com. A VPN, proxy or firewall may be blocking it, or your connection dropped.",
    action: 'check-connection',
  },
  TIMEOUT: { message: 'Claude took too long to answer. Try again.', action: 'retry' },
  ABORTED: { message: 'Cancelled.', action: 'none' },
  BUDGET_EXCEEDED: {
    message:
      "You've reached your spending cap. Raise it in Options → Budget, or wait until it resets.",
    action: 'raise-budget',
  },
  REFUSED: { message: "Claude couldn't help with this text.", action: 'retry' },
  TRUNCATED: { message: 'The answer was cut off before it finished.', action: 'retry' },
  BAD_RESPONSE: {
    message: "Claude's answer couldn't be read. Nothing was changed.",
    action: 'retry',
  },
  BAD_REQUEST: {
    message:
      'Claude rejected the request. If you changed a model in Options, try the default model.',
    action: 'fix-model',
  },
  TOO_LARGE: { message: 'This text is too long. Select a smaller part.', action: 'select-less' },
  BILLING: {
    message:
      'Check your Anthropic Console billing: the account may be out of credit or at its spend limit.',
    action: 'open-console',
  },
  UNSUPPORTED_PAGE: {
    message: "Nib can't work on this page. Use the Scratchpad instead.",
    action: 'use-scratchpad',
  },
  // LanguageTool (Phase 6c): only live checks use it, so these show on the
  // Badge. Its way out is Options → Checking engine, where Test connection
  // says what is wrong.
  LT_UNREACHABLE: {
    message:
      "Couldn't reach your LanguageTool server. Make sure it is running, or check its address in Options → Checking engine.",
    action: 'fix-languagetool',
  },
  LT_BAD_URL: {
    message:
      "Something answered at your LanguageTool address, but it isn't LanguageTool's API. Check the address and port.",
    action: 'fix-languagetool',
  },
  LT_TIMEOUT: {
    message: 'Your LanguageTool server took too long to answer. It may still be starting.',
    action: 'fix-languagetool',
  },
  LT_BAD_RESPONSE: {
    message:
      "The answer from your LanguageTool address couldn't be read. Check that it is a LanguageTool server.",
    action: 'fix-languagetool',
  },
  LT_SERVER_ERROR: {
    message: 'Your LanguageTool server reported an error. Check that it runs and supports English.',
    action: 'fix-languagetool',
  },
  LT_NO_ACCESS: {
    message:
      'Nib needs your permission to reach your LanguageTool server. Allow it in Options → Checking engine.',
    action: 'fix-languagetool',
  },
  UNKNOWN: { message: 'Something went wrong. Try again.', action: 'retry' },
};

/** An error that already carries a Nib code. Its message is the code, never user text. */
export class NibError extends Error {
  readonly code: ErrorCode;
  readonly field: ModelField | null;

  constructor(code: ErrorCode, field: ModelField | null = null) {
    super(code);
    this.name = 'NibError';
    this.code = code;
    this.field = field;
  }
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}
