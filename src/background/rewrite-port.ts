import type { Engine } from '../engine/engine';
import { MAX_REWRITE_CHARS } from '../shared/constants';
import { NibError, type ErrorCode } from '../shared/errors';
import type { Logger } from '../shared/log';
import {
  REWRITE_PORT,
  type RewriteClientMessage,
  type RewriteServerMessage,
  type Usage,
  rewriteClientMessageSchema,
} from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import type { SecretStore } from './secrets';

/**
 * The background end of the `rewrite` Port (docs/PLAN.md section 3.4, step 4).
 * One Port carries one rewrite at a time. Cancel, or the Port closing (panel
 * closed, tab gone), aborts the request so it costs nothing more (RWR-03).
 * Nothing here logs or stores text: only lengths, codes and token counts.
 */

export interface RewriteBudget {
  /** Before the request: may it run? `confirmed`: you chose "Rewrite anyway" (NET-07). */
  allow(request: {
    model: string;
    text: string;
    confirmed: boolean;
  }): Promise<{ ok: true } | { ok: false; canOverride: boolean }>;
  /** After it: what each billed attempt used. */
  record(usage: readonly Usage[], kind: 'check' | 'rewrite'): Promise<void>;
}

export interface PortLike {
  readonly name: string;
  readonly sender?: { id?: string | undefined } | undefined;
  postMessage(message: RewriteServerMessage): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
  disconnect(): void;
}

export interface RewritePortDeps {
  runtimeId: string;
  engine: Engine;
  secrets: Pick<SecretStore, 'get'>;
  settings: Pick<SettingsStore, 'get'>;
  budget?: RewriteBudget;
  isOnline: () => boolean;
  log: Logger;
  /**
   * Called for every message on the Port. Firefox doesn't count Port
   * messages as activity, so its event page would stop 30 s into a long
   * rewrite; there this makes an extension API call, which does (FFX-02).
   */
  onActivity?: () => void;
}

type StartMessage = Extract<RewriteClientMessage, { type: 'start' }>;

export function createRewritePortHandler(deps: RewritePortDeps): (port: PortLike) => void {
  const { engine, secrets, settings, budget, isOnline, log } = deps;

  return (port) => {
    if (port.name !== REWRITE_PORT) return;
    // Only Nib's own content scripts and pages (PRV-06).
    if (port.sender?.id !== deps.runtimeId) {
      log.warn('message.rejected', { reason: 'sender', kind: 'port.rewrite' });
      port.disconnect();
      return;
    }

    let closed = false;
    let running: AbortController | null = null;

    const post = (message: RewriteServerMessage) => {
      if (closed) return;
      try {
        port.postMessage(message);
      } catch {
        closed = true;
      }
    };
    const fail = (code: ErrorCode, extra: { canOverride?: boolean } = {}) =>
      post({ type: 'error', code, ...extra });

    async function run(start: StartMessage, controller: AbortController): Promise<void> {
      const { signal } = controller;
      // RWR-10: never truncate silently; the panel asks you to select a part.
      if (start.text.length > MAX_REWRITE_CHARS) return fail('TOO_LARGE');
      const apiKey = await secrets.get();
      // NET-01: say "Add your API key" instead of failing silently.
      if (!apiKey) return fail('NO_KEY');
      if (!isOnline()) return fail('OFFLINE');
      const current = await settings.get();
      const model = current.models.rewrite;
      if (budget) {
        const verdict = await budget.allow({
          model,
          text: start.text,
          confirmed: start.confirmOverBudget === true,
        });
        if (!verdict.ok) return fail('BUDGET_EXCEEDED', { canOverride: verdict.canOverride });
      }
      if (signal.aborted) return undefined;

      const started = Date.now();
      log.info('engine.request', { kind: 'rewrite', model, chars: start.text.length });
      for await (const event of engine.rewrite({
        apiKey,
        model,
        effort: current.effort.rewrite,
        mode: start.mode,
        text: start.text,
        instruction: start.instruction,
        dialect: current.dialect,
        styleProfile: current.styleProfile,
        signal,
      })) {
        if (event.type !== 'done') {
          post(event);
          continue;
        }
        await budget?.record(event.billed, 'rewrite');
        const outTokens = event.billed.reduce((sum, u) => sum + u.outTokens, 0);
        const inTokens = event.billed.reduce((sum, u) => sum + u.inTokens, 0);
        log.info('engine.request', {
          kind: 'rewrite.done',
          model: event.usage.model,
          ok: true,
          ms: Date.now() - started,
          inTokens,
          outTokens,
          chars: event.fullText.length,
        });
        post({
          type: 'done',
          fullText: event.fullText,
          usage: event.usage,
          stopReason: event.stopReason,
        });
      }
      return undefined;
    }

    port.onDisconnect.addListener(() => {
      closed = true;
      running?.abort();
    });

    port.onMessage.addListener((raw) => {
      deps.onActivity?.();
      const parsed = rewriteClientMessageSchema.safeParse(raw);
      if (!parsed.success) {
        log.warn('message.rejected', { reason: 'schema', kind: 'port.rewrite' });
        fail('BAD_REQUEST');
        return;
      }
      const message = parsed.data;
      if (message.type === 'keepalive') return;
      if (message.type === 'cancel') {
        running?.abort();
        return;
      }
      // One rewrite at a time per Port: the panel opens a new Port for Retry.
      if (running) return;
      const controller = new AbortController();
      running = controller;
      void run(message, controller)
        .catch((error: unknown) => {
          const code = error instanceof NibError ? error.code : 'UNKNOWN';
          log.warn('engine.error', { kind: 'rewrite', code });
          // A cancelled request needs no message: the panel already shows "Cancelled".
          if (code !== 'ABORTED') fail(code);
        })
        .finally(() => {
          if (running === controller) running = null;
        });
    });
  };
}
