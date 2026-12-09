import { LOG_BUFFER_SIZE } from './constants';
import { ERROR_CODES, type ErrorCode } from './errors';
import { MODEL_ID_RE, isOrigin, isRecord } from './guards';

/**
 * Metadata-only logging (docs/PLAN.md section 3.10, rule 6).
 *
 * There is no parameter for text. An event is a name from a fixed list plus
 * metadata from a fixed set of fields: numbers, error codes, origins, model
 * IDs and short enums. Anything else is dropped at runtime, so even a cast
 * can't smuggle typed text or an API key into the diagnostics buffer.
 */

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const LOG_EVENTS = [
  'startup',
  'settings.migrated',
  'message.rejected',
  'key.saved',
  'key.cleared',
  'key.tested',
  'engine.request',
  'engine.error',
  'command',
  'diag',
] as const;
export type LogEvent = (typeof LOG_EVENTS)[number];

/**
 * The diagnostics kinds a content script may report (PRV-10): how an edit
 * went in (task 1.8: `apply.<strategy>`, a rollback, the clipboard, a
 * failure, Back to original) and Fix all. The background refuses any other.
 */
export const CONTENT_DIAG_KINDS = [
  'apply.insert-text',
  'apply.setter',
  'apply.beforeinput',
  'apply.paste',
  'apply.clipboard',
  'apply.rollback',
  'apply.failed',
  'apply.undo',
  'fix-all',
] as const;
export type ContentDiagKind = (typeof CONTENT_DIAG_KINDS)[number];

export const REJECT_REASONS = ['sender', 'schema', 'context', 'unhandled'] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export const COMMAND_NAMES = ['open-panel', 'next-issue', 'toggle-site'] as const;

export interface LogMeta {
  origin?: string;
  model?: string;
  code?: ErrorCode;
  reason?: RejectReason;
  /** A message type or command name from Nib's own fixed lists. */
  kind?: string;
  ok?: boolean;
  status?: number;
  ms?: number;
  inTokens?: number;
  outTokens?: number;
  count?: number;
  /** A length in characters. Never the characters. */
  chars?: number;
}

export interface LogEntry {
  readonly t: number;
  readonly level: LogLevel;
  readonly event: LogEvent;
  readonly meta: Readonly<LogMeta>;
}

const KIND_RE = /^[a-z][a-z0-9.-]{0,39}$/;

/** Anthropic keys start with `sk-`. Defence in depth: such a value is never kept, whatever the field. */
function looksLikeSecret(value: string): boolean {
  return /^sk-/i.test(value);
}

const NUMBER_FIELDS = ['status', 'ms', 'inTokens', 'outTokens', 'count', 'chars'] as const;

/** Keep only allowed fields with allowed values. Exported for tests and for diag.event messages. */
export function sanitizeMeta(meta: unknown): LogMeta {
  const out: LogMeta = {};
  if (!isRecord(meta)) return out;
  if (isOrigin(meta.origin)) out.origin = meta.origin;
  if (
    typeof meta.model === 'string' &&
    MODEL_ID_RE.test(meta.model) &&
    !looksLikeSecret(meta.model)
  ) {
    out.model = meta.model;
  }
  if (typeof meta.code === 'string' && (ERROR_CODES as readonly string[]).includes(meta.code)) {
    out.code = meta.code as ErrorCode;
  }
  if (
    typeof meta.reason === 'string' &&
    (REJECT_REASONS as readonly string[]).includes(meta.reason)
  ) {
    out.reason = meta.reason as RejectReason;
  }
  if (typeof meta.kind === 'string' && KIND_RE.test(meta.kind) && !looksLikeSecret(meta.kind)) {
    out.kind = meta.kind;
  }
  if (typeof meta.ok === 'boolean') out.ok = meta.ok;
  for (const field of NUMBER_FIELDS) {
    const value = meta[field];
    if (typeof value === 'number' && Number.isFinite(value)) out[field] = value;
  }
  return out;
}

export function isLogEvent(value: unknown): value is LogEvent {
  return typeof value === 'string' && (LOG_EVENTS as readonly string[]).includes(value);
}

export interface Logger {
  debug(event: LogEvent, meta?: LogMeta): void;
  info(event: LogEvent, meta?: LogMeta): void;
  warn(event: LogEvent, meta?: LogMeta): void;
  error(event: LogEvent, meta?: LogMeta): void;
  /** Oldest first. */
  entries(): LogEntry[];
  clear(): void;
  /**
   * Put back entries kept elsewhere (the background keeps its buffer in
   * storage.session across service worker restarts, task 4.7), before the
   * ones written since. Each is checked again: anything not an entry is dropped.
   */
  restore(entries: unknown): void;
  /** Called after every entry written or restored, and after clear. Returns an unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** One stored entry, checked field by field; null when it isn't one. */
export function parseLogEntry(value: unknown): LogEntry | null {
  if (!isRecord(value)) return null;
  const { t, level, event, meta } = value;
  if (typeof t !== 'number' || !Number.isFinite(t)) return null;
  if (typeof level !== 'string' || !(LOG_LEVELS as readonly string[]).includes(level)) return null;
  if (!isLogEvent(event)) return null;
  return Object.freeze({
    t,
    level: level as LogLevel,
    event,
    meta: Object.freeze(sanitizeMeta(meta)),
  });
}

export interface LoggerOptions {
  capacity?: number;
  minLevel?: LogLevel;
  now?: () => number;
  /** Also print to the console (development builds). Still metadata only. */
  echo?: boolean;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const capacity = Math.max(1, options.capacity ?? LOG_BUFFER_SIZE);
  const minRank = LOG_LEVELS.indexOf(options.minLevel ?? 'debug');
  const now = options.now ?? Date.now;
  let ring: LogEntry[] = [];
  let next = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  function write(level: LogLevel, event: LogEvent, meta?: LogMeta): void {
    if (LOG_LEVELS.indexOf(level) < minRank || !isLogEvent(event)) return;
    const entry: LogEntry = Object.freeze({
      t: now(),
      level,
      event,
      meta: Object.freeze(sanitizeMeta(meta)),
    });
    if (ring.length < capacity) ring.push(entry);
    else ring[next] = entry;
    next = (next + 1) % capacity;
    if (options.echo) console[level === 'debug' ? 'debug' : level](`[nib] ${event}`, entry.meta);
    notify();
  }

  function entries(): LogEntry[] {
    return ring.length < capacity ? [...ring] : [...ring.slice(next), ...ring.slice(0, next)];
  }

  return {
    debug: (event, meta) => write('debug', event, meta),
    info: (event, meta) => write('info', event, meta),
    warn: (event, meta) => write('warn', event, meta),
    error: (event, meta) => write('error', event, meta),
    entries,
    clear: () => {
      ring = [];
      next = 0;
      notify();
    },
    restore: (stored) => {
      if (!Array.isArray(stored)) return;
      const kept = stored.map(parseLogEntry).filter((e): e is LogEntry => e !== null);
      if (kept.length === 0) return;
      ring = [...kept, ...entries()].slice(-capacity);
      next = ring.length % capacity;
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The logger for the current context (each extension context has its own buffer). */
export const log: Logger = createLogger({ echo: import.meta.env.DEV });
