import type { Engine } from '../engine/engine';
import { MAX_REWRITE_CHARS } from '../shared/constants';
import type { Logger } from '../shared/log';
import type { RewriteMode, RewriteServerMessage, Usage } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import type { SecretStore } from './secrets';

/**
 * The one place a rewrite runs (docs/PLAN.md section 3.4, step 4, and Phase
 * 6b): for the panel's `rewrite` Port and for the desktop helper. The same
 * checks (too long, no key, offline, the budget), the same engine call with
 * your settings, and the same usage records, whoever asked (DSK-23).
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

export interface RewriteRunDeps {
  engine: Engine;
  secrets: Pick<SecretStore, 'get'>;
  settings: Pick<SettingsStore, 'get'>;
  budget?: RewriteBudget | undefined;
  isOnline: () => boolean;
  log: Logger;
}

export interface RewriteRunRequest {
  mode: RewriteMode;
  text: string;
  instruction?: string | undefined;
  /** You confirmed a rewrite over the daily cap (only allowed when hard stop is off, NET-07). */
  confirmOverBudget?: boolean | undefined;
}

export type RewriteRunEvent = Exclude<RewriteServerMessage, { type: 'error' }>;
export type RewriteRunRefusal = Extract<RewriteServerMessage, { type: 'error' }>;

/**
 * Runs one rewrite and passes the engine's events to `emit`. Resolves to a
 * refusal when a check stops it before any request, or to `undefined`.
 * Engine failures are thrown as the engine throws them (a `NibError`).
 */
export async function runRewrite(
  deps: RewriteRunDeps,
  request: RewriteRunRequest,
  signal: AbortSignal,
  emit: (event: RewriteRunEvent) => void,
): Promise<RewriteRunRefusal | undefined> {
  const { engine, secrets, settings, budget, isOnline, log } = deps;
  // RWR-10: never truncate silently; the panel asks you to select a part.
  if (request.text.length > MAX_REWRITE_CHARS) return { type: 'error', code: 'TOO_LARGE' };
  const apiKey = await secrets.get();
  // NET-01: say "Add your API key" instead of failing silently.
  if (!apiKey) return { type: 'error', code: 'NO_KEY' };
  if (!isOnline()) return { type: 'error', code: 'OFFLINE' };
  const current = await settings.get();
  const model = current.models.rewrite;
  if (budget) {
    const verdict = await budget.allow({
      model,
      text: request.text,
      confirmed: request.confirmOverBudget === true,
    });
    if (!verdict.ok) {
      return { type: 'error', code: 'BUDGET_EXCEEDED', canOverride: verdict.canOverride };
    }
  }
  if (signal.aborted) return undefined;

  const started = Date.now();
  log.info('engine.request', { kind: 'rewrite', model, chars: request.text.length });
  for await (const event of engine.rewrite({
    apiKey,
    model,
    effort: current.effort.rewrite,
    mode: request.mode,
    text: request.text,
    instruction: request.instruction,
    dialect: current.dialect,
    styleProfile: current.styleProfile,
    signal,
  })) {
    if (event.type !== 'done') {
      emit(event);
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
    emit({
      type: 'done',
      fullText: event.fullText,
      usage: event.usage,
      stopReason: event.stopReason,
    });
  }
  return undefined;
}
