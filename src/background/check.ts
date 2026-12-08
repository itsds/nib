import { DROP_REASONS, type DropReason, runPipeline, toDictionary } from '../core/issues';
import { isPaused } from '../core/pause';
import type { CheckResult, Engine } from '../engine/engine';
import { CHECK_PROMPT_VERSION } from '../engine/prompts/check';
import { NibError } from '../shared/errors';
import type { Logger } from '../shared/log';
import type { CheckResultMessage, RequestOf, Usage } from '../shared/messages';
import type { Settings, SettingsStore } from '../shared/settings';
import { isOriginEnabled, originOf } from '../shared/sites';
import type { Budget } from './budget';
import { type CachedIssue, type CheckCache, cacheKey } from './cache';
import type { DismissStore } from './dismissed';
import type { KeyStatusStore } from './key-status';
import type { CheckQueue } from './queue';
import type { Handler, Sender } from './router';
import type { SecretStore } from './secrets';

/**
 * The background side of a live check (docs/PLAN.md section 3.3, steps 5
 * and 6; task 3.3). A content script sends up to 8 units of text; this
 * answers with the issues for each, in the reply.
 *
 * In order: the site must be enabled with live checks on (PRV-01); a pause
 * answers `paused` (USR-05); no key or a rejected key stops here (NET-01,
 * NET-02). Units Nib has checked before come from the cache (LLM-05). Only
 * the others cost anything: they need a connection (NET-05) and room in the
 * daily budget (NET-07), then go through the shared queue (TIM-05, TIM-14,
 * NET-03) to the engine. An answer cut off at max_tokens, or a request the
 * API finds too large, is split in two and each half sent once (NET-09).
 * Every billed attempt is recorded for the budget. Diagnostics hold numbers
 * and codes, never text (PLAN 3.10).
 *
 * The answers, cached or new, then go through the issue pipeline with the
 * settings and dismissals as they are now (task 3.10: a dismissed
 * suggestion stays dismissed in every tab for 30 days, USR-02, LLM-05).
 */

export interface CheckDeps {
  settings: Pick<SettingsStore, 'get'>;
  secrets: Pick<SecretStore, 'get'>;
  keyStatus: Pick<KeyStatusStore, 'get'>;
  engine: Engine;
  cache: CheckCache;
  /** Dismissed suggestions (task 3.10). */
  dismissed: DismissStore;
  queue: CheckQueue;
  budget: Pick<Budget, 'status' | 'record' | 'count'>;
  log: Logger;
  isOnline: () => boolean;
  now?: () => number;
}

type Unit = RequestOf<'check.request'>['paragraphs'][number];

export interface CheckHandlers {
  'check.request': Handler<'check.request'>;
  'check.cancel': Handler<'check.cancel'>;
  'dismiss.add': Handler<'dismiss.add'>;
}

function tabIdOf(sender: Sender): number | null {
  const tab = sender.tab as { id?: unknown } | undefined;
  return typeof tab?.id === 'number' ? tab.id : null;
}

/** One owner per tab, for fairness (TIM-14). */
export function ownerOf(sender: Sender): string {
  const tabId = tabIdOf(sender);
  return tabId === null ? 'tab:none' : `tab:${tabId}`;
}

/** One queue lane per field: the tab, the frame and the content script's field key. */
export function laneOf(sender: Sender, fieldKey: string): string {
  return `${ownerOf(sender)}:${sender.frameId ?? 0}:${fieldKey}`;
}

/** Split in two halves, in order. */
function halves<T>(items: readonly T[]): [T[], T[]] {
  const middle = Math.ceil(items.length / 2);
  return [items.slice(0, middle), items.slice(middle)];
}

export function createCheckHandlers(deps: CheckDeps): CheckHandlers {
  const { settings, secrets, keyStatus, engine, cache, dismissed, queue, budget, log, isOnline } =
    deps;
  const now = deps.now ?? Date.now;

  interface Run {
    apiKey: string;
    current: Settings;
    formality: RequestOf<'check.request'>['formality'];
    owner: string;
    lane: string;
    /** The lane's cancel count when the request arrived. */
    generation: number;
  }

  /**
   * TIM-09: cancels per lane. A cancel can arrive while its request is still
   * reading settings and the cache, before the queue holds anything to
   * cancel; the request sees the count moved and stops before the engine.
   */
  const cancels = new Map<string, number>();
  const generationOf = (lane: string) => cancels.get(lane) ?? 0;
  const MAX_LANES = 1_000;

  async function record(billed: Usage[]): Promise<void> {
    try {
      await budget.record(billed, 'check');
    } catch {
      log.warn('diag', { kind: 'budget.record', ok: false });
    }
  }

  /** One engine request through the queue. */
  async function ask(run: Run, units: readonly Unit[]): Promise<CheckResult> {
    if (generationOf(run.lane) !== run.generation) throw new NibError('ABORTED');
    const started = now();
    const result = await queue.run({
      owner: run.owner,
      field: run.lane,
      run: (signal) =>
        engine.check({
          apiKey: run.apiKey,
          model: run.current.models.check,
          effort: run.current.effort.check,
          dialect: run.current.dialect,
          formality: run.formality,
          paragraphs: units.map((u) => ({
            id: u.id,
            text: u.text,
            contextBefore: u.contextBefore,
          })),
          styleProfile: run.current.styleProfile,
          dictionary: run.current.dictionary,
          signal,
        }),
    });
    await record(result.billed);
    log.info('engine.request', {
      kind: 'check',
      model: result.usage.model,
      count: units.length,
      inTokens: result.usage.inTokens,
      outTokens: result.usage.outTokens,
      ms: now() - started,
      ok: result.outcome === 'ok',
    });
    if (result.outcome === 'invalid') {
      // LLM-07: no issues, and a note in the diagnostics. Never the answer's text.
      log.warn('engine.error', { kind: 'check', code: 'BAD_RESPONSE' });
    } else if (result.outcome === 'refusal') {
      log.warn('engine.error', { kind: 'check', code: 'REFUSED' });
    }
    return result;
  }

  /**
   * The model's issues for each unit, by unit ID. Units left out of the map
   * got no usable answer this time (an invalid answer): they aren't cached,
   * so a later check can try them again.
   */
  async function checkUnits(
    run: Run,
    units: readonly Unit[],
    split: boolean,
  ): Promise<Map<string, CachedIssue[]>> {
    const answers = new Map<string, CachedIssue[]>();
    let result: CheckResult;
    try {
      result = await ask(run, units);
    } catch (error) {
      // NET-09: too large for one request. Split once; a single unit can't be split.
      if (split && units.length > 1 && error instanceof NibError && error.code === 'TOO_LARGE') {
        return splitAndCheck(run, units);
      }
      throw error;
    }
    switch (result.outcome) {
      case 'ok': {
        for (const unit of units) answers.set(unit.id, []);
        for (const { paragraph_id: id, ...issue } of result.issues) answers.get(id)?.push(issue);
        return answers;
      }
      case 'truncated':
        // Cut off at max_tokens: split the batch and retry once (PLAN 3.7).
        if (split && units.length > 1) return splitAndCheck(run, units);
        // Too many issues for one answer even alone: show none, and don't pay again.
        for (const unit of units) answers.set(unit.id, []);
        return answers;
      case 'refusal':
        // LLM-08: no suggestions for this batch, and no retry loop.
        for (const unit of units) answers.set(unit.id, []);
        return answers;
      case 'invalid':
        return answers;
    }
  }

  async function splitAndCheck(
    run: Run,
    units: readonly Unit[],
  ): Promise<Map<string, CachedIssue[]>> {
    // One half after the other: a field has one request in flight (TIM-05).
    const [first, second] = halves(units);
    const a = await checkUnits(run, first, false);
    const b = await checkUnits(run, second, false);
    return new Map([...a, ...b]);
  }

  return {
    'check.request': async (request, { sender, fromExtensionPage }) => {
      const lane = laneOf(sender, request.fieldKey);
      const generation = generationOf(lane);
      const current = await settings.get();
      const origin = originOf(sender.url) ?? originOf(sender.origin);
      const site = origin ? current.sites[origin] : undefined;
      // PRV-01: only where you turned live checking on (and on Nib's own pages).
      const live = fromExtensionPage || (isOriginEnabled(current, origin) && site?.live === true);
      if (!live) throw new NibError('FORBIDDEN');
      // USR-05: the pause is checked before every check, so it ends on its own.
      if (isPaused(current, now())) return { results: [], paused: true };
      const apiKey = await secrets.get();
      if (!apiKey) throw new NibError('NO_KEY');
      if ((await keyStatus.get()) === 'invalid') throw new NibError('BAD_KEY');

      // The site's setting wins; Nib's own pages use what they asked for.
      const formality = site?.formality ?? request.formality;
      const keyOf = (unit: Unit) =>
        cacheKey({
          model: current.models.check,
          effort: current.effort.check,
          promptVersion: CHECK_PROMPT_VERSION,
          dialect: current.dialect,
          formality,
          styleProfile: current.styleProfile,
          text: unit.text,
          contextBefore: unit.contextBefore,
        });

      const answers = new Map<string, CachedIssue[]>();
      const misses: Unit[] = [];
      for (const unit of request.paragraphs) {
        const hit = await cache.get(keyOf(unit));
        if (hit) answers.set(unit.id, hit);
        else misses.push(unit);
      }

      if (misses.length > 0) {
        if (!isOnline()) throw new NibError('OFFLINE');
        // NET-07: at the daily cap, live checks pause (whatever the hard-stop setting).
        if ((await budget.status()).state === 'stop') throw new NibError('BUDGET_EXCEEDED');
        const run: Run = {
          apiKey,
          current,
          formality,
          owner: ownerOf(sender),
          lane,
          generation,
        };
        const fresh = await checkUnits(run, misses, true);
        const entries: [string, CachedIssue[]][] = [];
        for (const unit of misses) {
          const issues = fresh.get(unit.id);
          if (issues === undefined) continue;
          answers.set(unit.id, issues);
          entries.push([keyOf(unit), issues]);
        }
        await cache.set(entries);
      }

      // The pipeline runs on every answer, cached or new, with the settings as
      // they are now: a word added to the dictionary or a type turned off
      // while the check was out applies to its answer too (USR-03, USR-06).
      const latest = misses.length > 0 ? await settings.get() : current;
      const dismissedKeys = await dismissed.current();
      const options = {
        categories: latest.categories,
        minConfidence: latest.minConfidence,
        dictionary: toDictionary(latest.dictionary),
        isDismissed: (key: string) => dismissedKeys.has(key),
      };
      const dropped: Partial<Record<DropReason, number>> = {};
      const results: CheckResultMessage['results'] = request.paragraphs.map((unit) => {
        const out = runPipeline(answers.get(unit.id) ?? [], unit.text, options);
        for (const [reason, n] of Object.entries(out.dropped) as [DropReason, number][]) {
          dropped[reason] = (dropped[reason] ?? 0) + n;
        }
        return { id: unit.id, issues: out.issues };
      });
      // TXT-08 and the rest: counts only, never text.
      for (const reason of DROP_REASONS) {
        const count = dropped[reason];
        if (count) log.debug('diag', { kind: `issues.${reason}`, count });
      }
      return { results };
    },

    'check.cancel': async ({ fieldKey }, { sender }) => {
      const lane = laneOf(sender, fieldKey);
      const next = generationOf(lane) + 1;
      // Re-inserted, so the map keeps lanes in order of their last cancel.
      cancels.delete(lane);
      cancels.set(lane, next);
      // Oldest lanes first: a lane is a field in a tab, and tabs come and go.
      if (cancels.size > MAX_LANES) cancels.delete(cancels.keys().next().value as string);
      return Promise.resolve({ cancelled: queue.cancel(lane) });
    },

    // A card's "Dismiss" (USR-02): the key is a hash; neither it nor any text is logged.
    'dismiss.add': async ({ key }) => {
      const result = await dismissed.add(key);
      log.info('diag', { kind: `dismiss.${result}` });
      // The usage dashboard counts it (task 4.6); a failed count changes nothing else.
      await budget.count('dismissed').catch(() => undefined);
      return { result };
    },
  };
}
