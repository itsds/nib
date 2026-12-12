import { reviewRewrite, warningWords } from '../core/review';
import { MAX_REWRITE_CHARS, type OptionsSection } from '../shared/constants';
import {
  DESKTOP_HOST,
  DESKTOP_MAX_MESSAGE_BYTES,
  DESKTOP_MAX_WARNINGS,
  DESKTOP_MAX_WARNING_CHARS,
  DESKTOP_PROGRESS_MS,
  DESKTOP_PROTOCOL,
  type FromHelper,
  type HelperInfo,
  type ToHelper,
  fromHelperSchema,
  messageBytes,
} from '../shared/desktop';
import { ERROR_INFO, NibError, type ErrorCode } from '../shared/errors';
import type { DesktopState, DesktopStatus } from '../shared/messages';
import { MODE_LABELS, REWRITE_MODES } from '../shared/modes';
import { type RewriteRunDeps, type RewriteRunRefusal, runRewrite } from './rewrite-run';

/**
 * Nib's end of the desktop helper (docs/PLAN.md, Phase 6b). While you have it
 * turned on (the optional `nativeMessaging` permission), the background keeps
 * one native port open to the helper's bridge: it keeps the service worker
 * (Chrome 105+) or the event page (Firefox) alive, and an unexpected
 * disconnect reconnects with backoff (DSK-30). Rewrites the helper asks for
 * run through the same runner as the panel's (DSK-23), and the review
 * (clean-up and warnings) happens here, so the helper gets the panel's words.
 * Nothing here logs or stores text: states, codes and lengths only.
 */

/** The part of `runtime.Port` Nib uses for the native port. */
export interface NativePort {
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: (port: unknown) => void): void };
  disconnect(): void;
}

export interface DesktopDeps extends RewriteRunDeps {
  browser: 'chrome' | 'firefox';
  extensionId: string;
  /** Nib's version (the manifest's). */
  version: string;
  /** Do we have `nativeMessaging`? You turned the helper on. */
  hasPermission: () => Promise<boolean>;
  /** `runtime.connectNative`; Chrome has none until the permission is given. */
  connectNative: () => ((host: string) => NativePort) | undefined;
  /** Why the port closed: Chrome's `runtime.lastError`, Firefox's `port.error`. */
  disconnectReason: (port: unknown) => string | undefined;
  openOptions: (section: OptionsSection) => Promise<unknown>;
  /** Firefox: an extension API call keeps the event page awake (FFX-02). */
  onActivity?: (() => void) | undefined;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

export interface DesktopConnection {
  /** Connect if the helper is on and no port is open. Safe to call at any wake-up. */
  start(): Promise<void>;
  /** The permission was taken away: close the port, cancel everything. */
  stop(): void;
  status(): Promise<DesktopStatus>;
  /** Options → "Check again" or just turned on: connect, then wait a little for an answer. */
  connectNow(waitMs?: number): Promise<DesktopStatus>;
}

/** After an unexpected disconnect: wait this long, then this long… then wait for the next wake-up. */
export const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;
/** How long Options waits for the helper's first answer. */
export const CONNECT_WAIT_MS = 1_500;

/** The Options section with the setting that fixes an error, as the panel's Recovery does (task 5.5). */
export function sectionFor(code: ErrorCode): OptionsSection | undefined {
  switch (ERROR_INFO[code].action) {
    case 'add-key':
    case 'fix-key':
      return 'key';
    case 'fix-model':
      return 'models';
    case 'raise-budget':
      return 'budget';
    case 'fix-languagetool':
      return 'engine';
    default:
      return undefined;
  }
}

/** The extension's words for a code; a refusal in the panel's words. */
export function messageFor(code: ErrorCode): string {
  return code === 'REFUSED' ? "Couldn't rewrite this text." : ERROR_INFO[code].message;
}

/**
 * Chrome's extension APIs fail with "The browser is shutting down." while it
 * closes: not an error to report (DSK-29).
 */
export function browserClosing(error: unknown): boolean {
  return error instanceof Error && /browser is shutting down/i.test(error.message);
}

/** Chrome's and Firefox's reasons, in the states Options shows (DSK-27, DSK-28). */
export function stateForReason(reason: string | undefined): 'not-installed' | 'forbidden' | null {
  if (!reason) return null;
  // Firefox says this for both "not installed" and "not allowed", on purpose.
  if (/not found|No such native application|not registered/i.test(reason)) return 'not-installed';
  if (/forbidden/i.test(reason)) return 'forbidden';
  return null;
}

export function createDesktopConnection(deps: DesktopDeps): DesktopConnection {
  const { log } = deps;
  const setTimer = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as number));
  const now = deps.now ?? (() => Date.now());

  let port: NativePort | null = null;
  let state: DesktopState = 'off';
  let helper: HelperInfo | undefined;
  /** The bridge answered on this port: it runs, so a disconnect is worth a retry. */
  let bridgeSeen = false;
  let attempt = 0;
  let retryTimer: unknown = null;
  const running = new Map<string, AbortController>();
  const waiters = new Set<() => void>();

  function setState(next: DesktopState): void {
    if (next !== state) log.info('diag', { kind: `desktop.${next}` });
    state = next;
    if (next !== 'connected') helper = undefined;
    for (const wake of waiters) wake();
  }

  function post(message: ToHelper): void {
    if (!port) return;
    try {
      port.postMessage(message);
    } catch {
      // The port closed under us; onDisconnect follows.
    }
  }

  function abortAll(): void {
    for (const controller of running.values()) controller.abort();
    running.clear();
  }

  function clearRetry(): void {
    if (retryTimer !== null) clearTimer(retryTimer);
    retryTimer = null;
  }

  function welcome(): void {
    post({
      type: 'welcome',
      version: deps.version,
      protocol: DESKTOP_PROTOCOL,
      browser: deps.browser,
      maxChars: MAX_REWRITE_CHARS,
      modes: REWRITE_MODES.map((id) => ({ id, label: MODE_LABELS[id] })),
    });
  }

  /** A different protocol: say which side to update; no rewrites (DSK-32). */
  function protocolState(protocol: number): DesktopState | null {
    if (protocol < DESKTOP_PROTOCOL) return 'update-helper';
    if (protocol > DESKTOP_PROTOCOL) return 'update-nib';
    return null;
  }

  function fail(id: string, refusal: Omit<RewriteRunRefusal, 'type'>): void {
    const section = sectionFor(refusal.code);
    post({
      type: 'rewrite.error',
      id,
      code: refusal.code,
      message: messageFor(refusal.code),
      ...(refusal.canOverride !== undefined ? { canOverride: refusal.canOverride } : {}),
      ...(section ? { section } : {}),
    });
  }

  async function rewrite(start: Extract<FromHelper, { type: 'rewrite.start' }>): Promise<void> {
    const { id } = start;
    if (state !== 'connected') {
      // No `hello` yet, or the protocols differ: the tray must not rewrite.
      fail(id, { code: 'BAD_REQUEST' });
      return;
    }
    if (running.has(id)) return;
    // One rewrite at a time: a new one means the tray moved on.
    abortAll();
    const controller = new AbortController();
    running.set(id, controller);
    let raw = '';
    let lastProgress = 0;
    try {
      const refusal = await runRewrite(deps, start, controller.signal, (event) => {
        if (controller.signal.aborted) return;
        if (event.type === 'thinking') {
          post({ type: 'rewrite.thinking', id });
        } else if (event.type === 'delta') {
          raw += event.text;
          const t = now();
          if (t - lastProgress >= DESKTOP_PROGRESS_MS) {
            lastProgress = t;
            post({ type: 'rewrite.progress', id, chars: raw.length });
          }
        } else {
          const review = reviewRewrite({
            source: start.text,
            raw: event.fullText,
            mode: start.mode,
            stopReason: event.stopReason,
          });
          if (!review.text.trim()) {
            fail(id, { code: 'BAD_RESPONSE' });
            return;
          }
          const done: ToHelper = {
            type: 'rewrite.done',
            id,
            text: review.text,
            changed: review.text !== start.text,
            incomplete: review.warnings.some((w) => w.kind === 'incomplete'),
            warnings: review.warnings
              .filter((w) => w.kind !== 'incomplete')
              .slice(0, DESKTOP_MAX_WARNINGS)
              .map((w) => warningWords(w).slice(0, DESKTOP_MAX_WARNING_CHARS)),
          };
          // The browser refuses nothing this way, but the helper reads at most 1 MB (DSK-33).
          if (messageBytes(done) > DESKTOP_MAX_MESSAGE_BYTES) {
            fail(id, { code: 'TOO_LARGE' });
            return;
          }
          post(done);
        }
      });
      if (refusal && !controller.signal.aborted) fail(id, refusal);
    } catch (error: unknown) {
      // Chrome is closing (DSK-29): its APIs fail with this, and the port
      // closes next, so the helper says the connection was lost. No answer.
      if (browserClosing(error)) {
        log.info('diag', { kind: 'desktop.browser-closing' });
        return;
      }
      const code = error instanceof NibError ? error.code : 'UNKNOWN';
      log.warn('engine.error', { kind: 'desktop.rewrite', code });
      // A cancel needs no answer: the tray asked for it (DSK-04).
      if (code !== 'ABORTED' && !controller.signal.aborted) fail(id, { code });
    } finally {
      if (running.get(id) === controller) running.delete(id);
    }
  }

  function onMessage(raw: unknown): void {
    deps.onActivity?.();
    const parsed = fromHelperSchema.safeParse(raw);
    if (!parsed.success) {
      // DSK-33: dropped, the connection stays.
      log.warn('message.rejected', { reason: 'schema', kind: 'desktop' });
      return;
    }
    const message = parsed.data;
    switch (message.type) {
      case 'bridge': {
        bridgeSeen = true;
        attempt = 0;
        const mismatch = protocolState(message.protocol);
        if (mismatch) {
          setState(mismatch);
          return;
        }
        if (message.state === 'waiting') {
          abortAll();
          setState('not-running');
        } else {
          if (state !== 'connected') setState('connecting');
          welcome();
        }
        return;
      }
      case 'hello': {
        const mismatch = protocolState(message.protocol);
        if (mismatch) {
          setState(mismatch);
          return;
        }
        setState('connected');
        helper = {
          version: message.version,
          protocol: message.protocol,
          os: message.os,
          hotkey: message.hotkey,
          hotkeyState: message.hotkeyState,
          accessibility: message.accessibility,
        };
        for (const wake of waiters) wake();
        return;
      }
      case 'rewrite.start':
        void rewrite(message);
        return;
      case 'rewrite.cancel':
        running.get(message.id)?.abort();
        running.delete(message.id);
        return;
      case 'options.open':
        void deps.openOptions(message.section).catch(() => undefined);
        return;
    }
  }

  function scheduleRetry(): void {
    clearRetry();
    const delay = RECONNECT_DELAYS_MS[attempt];
    if (delay === undefined) {
      // Tried enough: wait for the next wake-up or "Check again" (DSK-27).
      setState('failed');
      return;
    }
    attempt += 1;
    setState('connecting');
    retryTimer = setTimer(() => {
      retryTimer = null;
      void connect();
    }, delay);
  }

  function onDisconnect(closed: unknown): void {
    const reason = deps.disconnectReason(closed);
    port = null;
    abortAll();
    const known = stateForReason(reason);
    const wasRunning = bridgeSeen;
    bridgeSeen = false;
    if (known) {
      log.info('diag', { kind: `desktop.closed.${known}` });
      setState(known);
      return;
    }
    log.info('diag', { kind: 'desktop.closed', ok: wasRunning });
    // The bridge ran and stopped (Chrome: "Native host has exited."), or it
    // couldn't start: try again a few times (DSK-30).
    scheduleRetry();
  }

  async function connect(): Promise<void> {
    if (port) return;
    if (!(await deps.hasPermission())) {
      setState('off');
      return;
    }
    if (port) return;
    const connectNative = deps.connectNative();
    if (!connectNative) {
      setState('off');
      return;
    }
    let opened: NativePort;
    try {
      opened = connectNative(DESKTOP_HOST);
    } catch {
      setState('failed');
      return;
    }
    port = opened;
    bridgeSeen = false;
    setState('connecting');
    opened.onMessage.addListener((message) => {
      if (port === opened) onMessage(message);
    });
    opened.onDisconnect.addListener((closed) => {
      if (port === opened) onDisconnect(closed);
    });
  }

  async function status(): Promise<DesktopStatus> {
    const on = await deps.hasPermission();
    if (!on && state !== 'off') {
      // Taken away in the browser's own settings.
      stopNow();
    }
    return {
      on,
      state: on ? state : 'off',
      extensionId: deps.extensionId,
      browser: deps.browser,
      ...(helper && state === 'connected' ? { helper } : {}),
    };
  }

  function stopNow(): void {
    clearRetry();
    attempt = 0;
    abortAll();
    const open = port;
    port = null;
    try {
      open?.disconnect();
    } catch {
      // Already closed.
    }
    setState('off');
  }

  return {
    async start() {
      if (retryTimer !== null) return;
      if (state === 'failed') attempt = 0;
      await connect();
    },
    stop: stopNow,
    status,
    async connectNow(waitMs = CONNECT_WAIT_MS) {
      clearRetry();
      attempt = 0;
      await connect();
      if (state === 'connecting') {
        await new Promise<void>((resolve) => {
          const done = () => {
            if (state === 'connecting') return;
            waiters.delete(done);
            clearTimer(timer);
            resolve();
          };
          const timer = setTimer(() => {
            waiters.delete(done);
            resolve();
          }, waitMs);
          waiters.add(done);
        });
      }
      return status();
    },
  };
}
