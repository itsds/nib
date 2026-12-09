import {
  DROP_REASONS,
  type DropReason,
  isCorrectness,
  runPipeline,
  toDictionary,
} from '../core/issues';
import { isPaused } from '../core/pause';
import type { CheckResult, CheckServer, Engine } from '../engine/engine';
import { LT_MAPPING_VERSION } from '../engine/languagetool';
import { CHECK_PROMPT_VERSION } from '../engine/prompts/check';
import { LANGUAGETOOL_MODEL, checkNeedsNetwork, isLocalServer } from '../shared/engine-settings';
import { NibError } from '../shared/errors';
import type { Logger } from '../shared/log';
import type { CheckResultMessage, RequestOf, Usage } from '../shared/messages';
import type { Category, Settings, SettingsStore } from '../shared/settings';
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
 *
 * Phase 6c: the settings name the engine for each check. Claude is as
 * above. LanguageTool needs no key and no budget: it needs Chrome's access
 * to your server (LTE-07) and, for a server on another computer, a
 * connection (LTE-18); it has its own queue with the same per-field rules,
 * and its checks are recorded at $0 (LTE-17). Hybrid asks both at once and
 * keeps correctness from LanguageTool and the rest from Claude (LTE-16).
 * Claude's half is skipped without a usable key, at a budget cap or offline,
 * and a failure there leaves LanguageTool's issues. Answers are cached per
 * engine and server address, so switching back costs nothing (LTE-21).
 */

export interface CheckDeps {
  settings: Pick<SettingsStore, 'get'>;
  secrets: Pick<SecretStore, 'get'>;
  keyStatus: Pick<KeyStatusStore, 'get'>;
  engine: Engine;
  /** The LanguageTool engine (Phase 6c). */
  server: CheckServer;
  /** Whether Chrome lets Nib reach the server at this address (LTE-07). */
  hasAccess: (serverUrl: string) => Promise<boolean>;
  cache: CheckCache;
  /** Dismissed suggestions (task 3.10). */
  dismissed: DismissStore;
  /** Claude's queue. */
  queue: CheckQueue;
  /** LanguageTool's: the same per-field rules, its own rate and back-off. */
  serverQueue: CheckQueue;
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
  'server.test': Handler<'server.test'>;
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

/** Which of an engine's issues a check keeps (LTE-16). */
export function keepsCategory(
  engine: Settings['engine']['check'],
  source: 'claude' | 'languagetool',
  category: Category,
): boolean {
  if (engine !== 'hybrid') return true;
  return source === 'languagetool' ? isCorrectness(category) : !isCorrectness(category);
}

export function createCheckHandlers(deps: CheckDeps): CheckHandlers {
  const {
    settings,
    secrets,
    keyStatus,
    engine,
    server,
    hasAccess,
    cache,
    dismissed,
    queue,
    serverQueue,
    budget,
    log,
    isOnline,
  } = deps;
  const now = deps.now ?? Date.now;

  interface Run {
    current: Settings;
    formality: RequestOf<'check.request'>['formality'];
    owner: string;
    lane: string;
    /** The lane's cancel count when the request arrived. */
    generation: number;
  }

  /** One engine's part of a check: its cache keys, when it may run, and its requests. */
  interface Source {
    readonly name: 'claude' | 'languagetool';
    keyOf(unit: Unit): string;
    /**
     * Before any request: throws the reason it can't run (no access,
     * offline, a budget cap). `optional` (hybrid's Claude half) gives false
     * instead, and the check goes on without it.
     */
    ready(optional: boolean): Promise<boolean>;
    /** Answers for units missing from the cache; see checkUnits. */
    fetch(units: readonly Unit[]): Promise<Map<string, CachedIssue[]>>;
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

  /** One engine request through its queue, recorded for the budget and the diagnostics. */
  async function ask(
    run: Run,
    units: readonly Unit[],
    through: CheckQueue,
    send: (signal: AbortSignal) => Promise<CheckResult>,
  ): Promise<CheckResult> {
    if (generationOf(run.lane) !== run.generation) throw new NibError('ABORTED');
    const started = now();
    const result = await through.run({ owner: run.owner, field: run.lane, run: send });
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

  const paragraphsOf = (units: readonly Unit[]) =>
    units.map((u) => ({ id: u.id, text: u.text, contextBefore: u.contextBefore }));

  /** The issues of an answer, by unit ID; every unit sent gets an entry. */
  function byUnit(units: readonly Unit[], result: CheckResult): Map<string, CachedIssue[]> {
    const answers = new Map<string, CachedIssue[]>();
    for (const unit of units) answers.set(unit.id, []);
    for (const { paragraph_id: id, ...issue } of result.issues) answers.get(id)?.push(issue);
    return answers;
  }

  function claudeSource(apiKey: string, run: Run): Source {
    const { current, formality } = run;
    const send = (units: readonly Unit[]) =>
      ask(run, units, queue, (signal) =>
        engine.check({
          apiKey,
          model: current.models.check,
          effort: current.effort.check,
          dialect: current.dialect,
          formality,
          paragraphs: paragraphsOf(units),
          styleProfile: current.styleProfile,
          dictionary: current.dictionary,
          signal,
        }),
      );

    /**
     * The model's issues for each unit, by unit ID. Units left out of the map
     * got no usable answer this time (an invalid answer): they aren't cached,
     * so a later check can try them again.
     */
    async function checkUnits(
      units: readonly Unit[],
      split: boolean,
    ): Promise<Map<string, CachedIssue[]>> {
      let result: CheckResult;
      try {
        result = await send(units);
      } catch (error) {
        // NET-09: too large for one request. Split once; a single unit can't be split.
        if (split && units.length > 1 && error instanceof NibError && error.code === 'TOO_LARGE') {
          return splitAndCheck(units);
        }
        throw error;
      }
      switch (result.outcome) {
        case 'ok':
          return byUnit(units, result);
        case 'truncated':
          // Cut off at max_tokens: split the batch and retry once (PLAN 3.7).
          if (split && units.length > 1) return splitAndCheck(units);
          // Too many issues for one answer even alone: show none, and don't pay again.
          return byUnit(units, { ...result, issues: [] });
        case 'refusal':
          // LLM-08: no suggestions for this batch, and no retry loop.
          return byUnit(units, { ...result, issues: [] });
        case 'invalid':
          return new Map();
      }
    }

    async function splitAndCheck(units: readonly Unit[]): Promise<Map<string, CachedIssue[]>> {
      // One half after the other: a field has one request in flight (TIM-05).
      const [first, second] = halves(units);
      const a = await checkUnits(first, false);
      const b = await checkUnits(second, false);
      return new Map([...a, ...b]);
    }

    return {
      name: 'claude',
      keyOf: (unit) =>
        cacheKey({
          model: current.models.check,
          effort: current.effort.check,
          promptVersion: CHECK_PROMPT_VERSION,
          dialect: current.dialect,
          formality,
          styleProfile: current.styleProfile,
          text: unit.text,
          contextBefore: unit.contextBefore,
        }),
      async ready(optional) {
        // NET-05: offline, nothing new is sent.
        if (!isOnline()) {
          if (optional) return false;
          throw new NibError('OFFLINE');
        }
        // NET-07: at the daily cap, live checks pause (whatever the hard-stop setting).
        if ((await budget.status()).state === 'stop') {
          if (optional) return false;
          throw new NibError('BUDGET_EXCEEDED');
        }
        return true;
      },
      fetch: (units) => checkUnits(units, true),
    };
  }

  function languageToolSource(run: Run): Source {
    const { current, formality } = run;
    const serverUrl = current.engine.languageToolUrl;
    return {
      name: 'languagetool',
      // LTE-21: per server address and mapping version. No model, effort or style profile.
      keyOf: (unit) =>
        cacheKey({
          model: `${LANGUAGETOOL_MODEL}:${serverUrl}`,
          effort: '',
          promptVersion: LT_MAPPING_VERSION,
          dialect: current.dialect,
          formality,
          styleProfile: '',
          text: unit.text,
          contextBefore: unit.contextBefore,
        }),
      async ready() {
        // LTE-18: a server on this computer works offline.
        if (checkNeedsNetwork('languagetool', serverUrl) && !isOnline()) {
          throw new NibError('OFFLINE');
        }
        // LTE-07: never a request without Chrome's access to the address.
        if (!(await hasAccess(serverUrl))) throw new NibError('LT_NO_ACCESS');
        return true;
      },
      // LanguageTool's checks don't count against a cap (LTE-17), and a
      // failure is an error: nothing is cached from it.
      fetch: async (units) =>
        byUnit(
          units,
          await ask(run, units, serverQueue, (signal) =>
            server.check({
              serverUrl,
              dialect: current.dialect,
              formality,
              paragraphs: paragraphsOf(units),
              signal,
            }),
          ),
        ),
    };
  }

  /**
   * One engine's answers for the units, from the cache or fresh. Fresh
   * answers are cached before anything else can fail. `null`: an optional
   * engine that couldn't run.
   */
  async function answersFrom(
    source: Source,
    units: readonly Unit[],
    optional: boolean,
  ): Promise<{ answers: Map<string, CachedIssue[]>; fresh: boolean } | null> {
    const answers = new Map<string, CachedIssue[]>();
    const misses: Unit[] = [];
    for (const unit of units) {
      const hit = await cache.get(source.keyOf(unit));
      if (hit) answers.set(unit.id, hit);
      else misses.push(unit);
    }
    if (misses.length === 0) return { answers, fresh: false };
    if (!(await source.ready(optional))) return null;
    const fresh = await source.fetch(misses);
    const entries: [string, CachedIssue[]][] = [];
    for (const unit of misses) {
      const issues = fresh.get(unit.id);
      if (issues === undefined) continue;
      answers.set(unit.id, issues);
      entries.push([source.keyOf(unit), issues]);
    }
    await cache.set(entries);
    return { answers, fresh: true };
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

      const choice = current.engine.check;
      const run: Run = {
        current,
        // The site's setting wins; Nib's own pages use what they asked for.
        formality: site?.formality ?? request.formality,
        owner: ownerOf(sender),
        lane,
        generation,
      };
      // Which engines answer, and whether each must (LTE-01, LTE-16).
      const parts: { source: Source; optional: boolean }[] = [];
      if (choice !== 'claude') parts.push({ source: languageToolSource(run), optional: false });
      if (choice !== 'languagetool') {
        const apiKey = await secrets.get();
        const usable = apiKey !== null && (await keyStatus.get()) !== 'invalid';
        if (choice === 'claude') {
          // NET-01, NET-02: no key or a rejected key stops here.
          if (!apiKey) throw new NibError('NO_KEY');
          if (!usable) throw new NibError('BAD_KEY');
        }
        // Hybrid without a usable key: LanguageTool's half alone.
        if (apiKey && usable) {
          parts.push({ source: claudeSource(apiKey, run), optional: choice === 'hybrid' });
        }
      }

      const settled = await Promise.allSettled(
        parts.map(({ source, optional }) => answersFrom(source, request.paragraphs, optional)),
      );
      const kept: { source: Source; answers: Map<string, CachedIssue[]> }[] = [];
      let fresh = false;
      for (const [index, outcome] of settled.entries()) {
        const part = parts[index];
        if (!part) continue;
        if (outcome.status === 'fulfilled') {
          if (outcome.value) {
            kept.push({ source: part.source, answers: outcome.value.answers });
            fresh ||= outcome.value.fresh;
          }
        } else if (part.optional) {
          // LTE-16: Claude's half failed; LanguageTool's issues still show. A code, never text.
          const reason: unknown = outcome.reason;
          log.warn('engine.error', {
            kind: 'check.hybrid',
            code: reason instanceof NibError ? reason.code : 'UNKNOWN',
          });
        } else {
          // An engine that must answer failed: its error is the check's. Another
          // engine's fresh answer is already cached, so it isn't paid for twice.
          throw outcome.reason;
        }
      }

      // The pipeline runs on every answer, cached or new, with the settings as
      // they are now: a word added to the dictionary or a type turned off
      // while the check was out applies to its answer too (USR-03, USR-06).
      const latest = fresh ? await settings.get() : current;
      const dismissedKeys = await dismissed.current();
      const options = {
        categories: latest.categories,
        minConfidence: latest.minConfidence,
        dictionary: toDictionary(latest.dictionary),
        isDismissed: (key: string) => dismissedKeys.has(key),
      };
      const dropped: Partial<Record<DropReason, number>> = {};
      const results: CheckResultMessage['results'] = request.paragraphs.map((unit) => {
        const raw = kept.flatMap(({ source, answers }) =>
          (answers.get(unit.id) ?? []).filter((issue) =>
            keepsCategory(choice, source.name, issue.category),
          ),
        );
        const out = runPipeline(raw, unit.text, options);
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
      return Promise.resolve({ cancelled: queue.cancel(lane) + serverQueue.cancel(lane) });
    },

    // A card's "Dismiss" (USR-02): the key is a hash; neither it nor any text is logged.
    'dismiss.add': async ({ key }) => {
      const result = await dismissed.add(key);
      log.info('diag', { kind: `dismiss.${result}` });
      // The usage dashboard counts it (task 4.6); a failed count changes nothing else.
      await budget.count('dismissed').catch(() => undefined);
      return { result };
    },

    // Options → Test connection (Phase 6c): a fixed sentence, never your text.
    // The log says whether the server is on this computer, never its address (LTE-20).
    'server.test': async ({ url }) => {
      const local = isLocalServer(url);
      let result: Awaited<ReturnType<CheckServer['test']>>;
      if (!(await hasAccess(url).catch(() => false))) result = { ok: false, code: 'LT_NO_ACCESS' };
      else if (!local && !isOnline()) result = { ok: false, code: 'OFFLINE' };
      else result = await server.test(url);
      const kind = `languagetool.test.${local ? 'local' : 'remote'}`;
      log.info(
        'diag',
        result.ok
          ? { kind, ok: true, ms: result.latencyMs }
          : { kind, ok: false, code: result.code },
      );
      return result;
    },
  };
}
