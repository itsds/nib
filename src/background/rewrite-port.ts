import type { Engine } from '../engine/engine';
import { NibError, type ErrorCode } from '../shared/errors';
import type { Logger } from '../shared/log';
import {
  REWRITE_PORT,
  type RewriteClientMessage,
  type RewriteServerMessage,
  rewriteClientMessageSchema,
} from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import { type RewriteBudget, runRewrite } from './rewrite-run';
import type { SecretStore } from './secrets';

export type { RewriteBudget } from './rewrite-run';

/**
 * The background end of the `rewrite` Port (docs/PLAN.md section 3.4, step 4).
 * One Port carries one rewrite at a time. Cancel, or the Port closing (panel
 * closed, tab gone), aborts the request so it costs nothing more (RWR-03).
 * The rewrite itself runs in `rewrite-run.ts`, shared with the desktop
 * helper (Phase 6b). Nothing here logs or stores text.
 */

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
      const refusal = await runRewrite(
        { engine, secrets, settings, budget, isOnline, log },
        start,
        controller.signal,
        post,
      );
      if (refusal) post(refusal);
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
