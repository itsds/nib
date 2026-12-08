import { changedRegion, mapOffset, moveThrough } from '../../core/reanchor';
import { paragraphs } from '../../core/segment';
import { type ErrorCode, NibError } from '../../shared/errors';
import type { LiveIssue, SendFn } from '../../shared/messages';
import type { Formality } from '../../shared/settings';
import type { Adapter, Change, ReplaceResult, TextSnapshot } from '../adapters/adapter';
import { type Gate, ParagraphVersions, type Timers, createScheduler } from '../scheduler';
import { cancelChecks, requestCheck } from './client';
import { type IssueCache, type PlannedUnit, batches, planChecks, unitsOf } from './plan';

/**
 * Live checking of one field (docs/PLAN.md section 3.3; task 3.5). It keeps
 * the field's issues on its current text:
 *
 * - An edit moves the issues with their text in the next animation frame,
 *   before any re-check. Issues the edit touched go at once (TIM-02, TIM-03).
 *   The edit handler itself only restarts the debounce.
 * - After a pause the Scheduler runs a check: units answered before come from
 *   the cache, the others are sent in batches, the ones you can see first
 *   (TIM-06), one batch at a time.
 * - An answer for text that changed while it was out is moved through the
 *   change; issues in changed parts are dropped (TIM-01). Answers that arrive
 *   for a field that is gone are dropped silently (TIM-15), and a fix you
 *   accepted wins over checks that were out when you accepted it (TIM-16).
 */

/** An issue on the field's current text: model offsets of the whole field. */
export interface PlacedIssue extends LiveIssue {
  /** Unique in the field while the text holds it: for UI keys. */
  id: string;
  /** The unit it was found in. */
  unitKey: string;
}

export type LiveStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'done' }
  | { state: 'paused' }
  | { state: 'error'; code: ErrorCode };

export interface LiveFieldOptions {
  adapter: Adapter;
  /** Unique in this frame: the background's lane for the field. */
  fieldKey: string;
  /** The page's origin, sent with each check; none on Nib's own pages. */
  site?: string | null;
  formality: () => Formality;
  debounceMs: () => number;
  /** The first closed gate (live/gates.ts), or null. */
  blocked: () => Gate | null;
  /** The page's answers by unit key (plan.ts). */
  cache: IssueCache;
  send?: SendFn;
  timers?: Timers;
  /** Runs `fn` before the next paint; returns a cancel. Default: requestAnimationFrame. */
  frame?: (fn: () => void) => () => void;
  /** The units on screen, sent first (TIM-06). Asked once per check, with the units to send. */
  visibleKeys?: (units: readonly PlannedUnit[]) => ReadonlySet<string>;
  /** The issues or the status changed. */
  onUpdate?: (field: LiveField) => void;
  /**
   * Issues this page hides before the background knows: a dismissed
   * suggestion, a word just added to the dictionary, a type just turned off
   * (USR-02, USR-03). Applied to every answer and to what is shown.
   */
  hidden?: (issue: LiveIssue) => boolean;
  /** A suggestion went into the text (the usage dashboard counts them, task 4.6). */
  onAccepted?: () => void;
  replyTimeoutMs?: number;
}

export interface LiveField {
  readonly adapter: Adapter;
  readonly fieldKey: string;
  /** The issues on the text as last synced, in text order. */
  issues(): readonly PlacedIssue[];
  status(): LiveStatus;
  /** An IME composition is in progress (TIM-04): the issues wait for it to end. */
  composing(): boolean;
  /** Move the issues to the field's text now. Reads the text, no layout. */
  sync(): void;
  /** Check soon without an edit: a field focused for the first time, new settings. */
  request(delayMs?: number): void;
  /** The field lost focus: check pending edits now. */
  flush(): void;
  /** A gate may have opened. */
  resume(): void;
  /**
   * A fix was accepted at this model offset of the current text (task 3.8).
   * Checks already out for its paragraph are discarded there (TIM-16).
   */
  accepted(at: number): void;
  /**
   * Apply an issue's fix (PLAN 3.3, step 10): the span must still read its
   * original, the Applier makes the minimal edit and verifies it, and the
   * accept wins over checks already out for its paragraph (TIM-16). The edit
   * re-checks the paragraph after the usual pause.
   */
  accept(id: string, choice?: number): Promise<ReplaceResult>;
  /** Apply `hidden` to the issues shown now (USR-03: at once, in every field). */
  refilter(): void;
  /**
   * Forget every issue and stop checking until the next edit: live checks
   * turned off (TIM-09). A field that becomes empty, sent or cleared by the
   * site, does this by itself (task 3.11).
   */
  clear(): void;
  destroy(): void;
  readonly destroyed: boolean;
}

/** Texts kept while a check is out (see `trail`). */
const MAX_TRAIL = 32;

/** Nothing but white space: a sent or cleared field (TIM-09). */
function blank(snapshot: Pick<TextSnapshot, 'text'>): boolean {
  return snapshot.text.trim() === '';
}

function defaultFrame(fn: () => void): () => void {
  const id = requestAnimationFrame(fn);
  return () => cancelAnimationFrame(id);
}

export function createLiveField(options: LiveFieldOptions): LiveField {
  const { adapter, fieldKey, cache } = options;
  const frame = options.frame ?? defaultFrame;
  const versions = new ParagraphVersions();
  let placed: PlacedIssue[] = [];
  /** The text `placed` refers to. */
  let seen: { version: number; text: string } | null = null;
  let status: LiveStatus = { state: 'idle' };
  let composing = false;
  let cancelFrame: (() => void) | null = null;
  let frameQueued = false;
  let destroyed = false;
  /**
   * While a check is out: the texts seen since it was asked, oldest first.
   * Its answer moves through each edit in turn, so two edits far apart don't
   * drop everything between them (TIM-01).
   */
  let trail: { version: number; text: string }[] = [];

  const scheduler = createScheduler({
    debounceMs: options.debounceMs,
    blocked: options.blocked,
    run,
    ...(options.timers ? { timers: options.timers } : {}),
  });

  function notify(): void {
    if (!destroyed) options.onUpdate?.(field);
  }

  function shown(issue: LiveIssue): boolean {
    return !options.hidden?.(issue);
  }

  function setStatus(next: LiveStatus): void {
    status = next;
    notify();
  }

  function dead(signal?: AbortSignal): boolean {
    return destroyed || adapter.destroyed || signal?.aborted === true;
  }

  /** Bring `placed` to the field's text; returns that text. */
  function syncText(): TextSnapshot {
    const snapshot = adapter.getText();
    if (seen && seen.version === snapshot.version) return snapshot;
    const before = seen;
    seen = { version: snapshot.version, text: snapshot.text };
    if (trail.length) {
      trail.push(seen);
      // Bounded: merging two steps only makes one change region wider.
      if (trail.length > MAX_TRAIL) trail.splice(1, 1);
    }
    if (before && placed.length && before.text !== snapshot.text) {
      placed = moveThrough(placed, before.text, snapshot.text);
      notify();
    }
    return snapshot;
  }

  /** An answer's issue, placed in the field's text at its unit. */
  function place(issue: LiveIssue, unit: PlannedUnit): PlacedIssue {
    const start = unit.start + issue.start;
    const end = unit.start + issue.end;
    return {
      ...issue,
      start,
      end,
      id: `${unit.key}:${issue.start}:${issue.key}`,
      unitKey: unit.key,
    };
  }

  /**
   * The issues of the text now: a unit answered before gets its answer from
   * the cache, any other keeps the issues `carried` into it.
   */
  function rebuild(snapshot: TextSnapshot, carried: readonly PlacedIssue[]): PlannedUnit[] {
    const units = unitsOf(snapshot.text, snapshot.blockBreaks);
    const next: PlacedIssue[] = [];
    for (const unit of units) {
      const cached = cache.get(unit.key);
      if (cached) {
        for (const issue of cached) {
          if (!shown(issue)) continue;
          const p = place(issue, unit);
          // Never on the wrong words, even if a hash collided.
          if (snapshot.text.slice(p.start, p.end) === p.original) next.push(p);
        }
        continue;
      }
      for (const issue of carried) {
        if (issue.start >= unit.start && issue.end <= unit.end) next.push(issue);
      }
    }
    placed = next;
    return units;
  }

  /** One batch's answer: cache it, then place it in the text as it is now. */
  function answer(
    asked: TextSnapshot,
    batch: readonly PlannedUnit[],
    results: readonly { id: string; issues: LiveIssue[] }[],
    ticket: number,
  ): void {
    const byKey = new Map(results.map((r) => [r.id, r.issues.filter(shown)]));
    for (const unit of batch) {
      const issues = byKey.get(unit.key);
      if (issues) cache.set(unit.key, issues);
    }
    const now = syncText();
    if (now.version === asked.version) {
      rebuild(now, placed);
      notify();
      return;
    }
    // TIM-01: the text changed while the check was out. Move the answer
    // through each change; it replaces what was there in the parts it covers.
    const steps = trail[0]?.version === asked.version ? trail : [asked, now];
    const paras = paragraphs(now.text, now.blockBreaks);
    const fresh: PlacedIssue[] = [];
    const covered: [number, number][] = [];
    for (const unit of batch) {
      const issues = byKey.get(unit.key);
      if (!issues) continue;
      let from = unit.start;
      let to = unit.end;
      let moved = issues.map((issue) => place(issue, unit));
      for (let i = 1; i < steps.length; i += 1) {
        const before = (steps[i - 1] as { text: string }).text;
        const after = (steps[i] as { text: string }).text;
        const change = changedRegion(before, after);
        from = mapOffset(from, change, 'start');
        to = mapOffset(to, change, 'end');
        moved = moveThrough(moved, before, after, change);
      }
      // TIM-16: a fix accepted in this paragraph while the check was out wins:
      // the answer is discarded there, and what was shown stays.
      const paragraph = paras.find((p) => from < p.end && to > p.start);
      if (paragraph && !versions.current(paragraph.id, ticket)) continue;
      covered.push([from, to]);
      fresh.push(...moved);
    }
    const kept = placed.filter(
      (issue) => !covered.some(([start, end]) => issue.start >= start && issue.end <= end),
    );
    rebuild(
      now,
      [...kept, ...fresh].sort((a, b) => a.start - b.start),
    );
    notify();
  }

  async function run(ticket: number, signal: AbortSignal): Promise<void> {
    // The Scheduler runs one check at a time: every older ticket is done.
    versions.settle();
    if (dead(signal)) return;
    const asked = syncText();
    trail = [{ version: asked.version, text: asked.text }];
    try {
      await check(ticket, signal, asked);
    } finally {
      trail = [];
    }
  }

  async function check(ticket: number, signal: AbortSignal, asked: TextSnapshot): Promise<void> {
    // An empty field has nothing to say: idle, not "all good" (TIM-09).
    if (!adapter.liveCheck().on || blank(asked)) {
      placed = [];
      setStatus({ state: 'idle' });
      return;
    }
    const units = rebuild(asked, placed);
    const visible = options.visibleKeys?.(units.filter((unit) => !cache.has(unit.key)));
    const plan = planChecks(
      units,
      (key) => cache.has(key),
      visible ? (unit) => visible.has(unit.key) : undefined,
    );
    if (!plan.fresh.length) {
      setStatus({ state: 'done' });
      return;
    }
    setStatus({ state: 'checking' });
    const parts = batches(plan.fresh);
    for (const [index, batch] of parts.entries()) {
      // You typed again: the next check plans afresh, with what this one cached.
      if (index > 0 && adapter.getText().version !== asked.version) return;
      let reply;
      try {
        reply = await requestCheck(
          {
            type: 'check.request',
            reqId: `${fieldKey}.${ticket}.${index}`,
            fieldKey,
            ...(options.site ? { site: options.site } : {}),
            formality: options.formality(),
            paragraphs: batch.map((unit) => ({
              id: unit.key,
              text: unit.text,
              ...(unit.contextBefore ? { contextBefore: unit.contextBefore } : {}),
            })),
          },
          {
            signal,
            ...(options.send ? { send: options.send } : {}),
            ...(options.replyTimeoutMs ? { timeoutMs: options.replyTimeoutMs } : {}),
          },
        );
      } catch (error) {
        // TIM-15: the field is gone, or the check was cancelled: nothing to say.
        if (dead(signal)) return;
        const code = error instanceof NibError ? error.code : 'UNKNOWN';
        if (code !== 'ABORTED') setStatus({ state: 'error', code });
        return;
      }
      if (dead(signal)) return;
      if (reply.paused) {
        setStatus({ state: 'paused' });
        return;
      }
      answer(asked, batch, reply.results, ticket);
    }
    setStatus({ state: 'done' });
  }

  /**
   * TIM-09, SITE-CL-04: the message was sent, or the site cleared the field.
   * Its underlines go and every check for it stops: the one waiting, the
   * one out and the one queued in the background.
   */
  function wipe(): void {
    const busy = scheduler.state();
    scheduler.cancel();
    if (busy.running || busy.queued) void cancelChecks(fieldKey, options.send);
    const changed = placed.length > 0 || status.state !== 'idle';
    placed = [];
    status = { state: 'idle' };
    if (changed) notify();
  }

  /** Read the text now; an emptied field is wiped. */
  function syncAndNotice(): void {
    const snapshot = syncText();
    if (blank(snapshot)) wipe();
  }

  function onChange(change: Change): void {
    if (destroyed) return;
    composing = change.composing;
    scheduler.edited(change.composing);
    // TIM-04: nothing moves while you compose; compositionend is a change too.
    if (change.composing || frameQueued) return;
    frameQueued = true;
    cancelFrame = frame(() => {
      frameQueued = false;
      if (!dead()) syncAndNotice();
    });
  }

  const unsubscribe = adapter.onChange(onChange);

  function destroy(): void {
    if (destroyed) return;
    const busy = scheduler.state();
    destroyed = true;
    scheduler.destroy();
    unsubscribe();
    cancelFrame?.();
    cancelFrame = null;
    placed = [];
    adapter.signal.removeEventListener('abort', destroy);
    // FLD-13: a check waiting in the background for this field never starts.
    if (busy.running || busy.queued) void cancelChecks(fieldKey, options.send);
  }

  function accepted(at: number): void {
    if (dead()) return;
    const snapshot = syncText();
    const paragraph = paragraphs(snapshot.text, snapshot.blockBreaks).find(
      (p) => at >= p.start && at <= p.end,
    );
    if (paragraph) versions.accepted([paragraph.id], scheduler.state().tickets);
  }

  adapter.signal.addEventListener('abort', destroy, { once: true });

  const field: LiveField = {
    adapter,
    fieldKey,
    issues: () => placed,
    status: () => status,
    composing: () => composing,
    sync() {
      if (!dead() && !composing) syncAndNotice();
    },
    request: (delayMs) => scheduler.request(delayMs),
    flush: () => scheduler.flush(),
    resume: () => scheduler.resume(),
    accepted,
    async accept(id, choice = 0) {
      if (dead()) return { status: 'gone' };
      syncText();
      const issue = placed.find((i) => i.id === id);
      if (!issue) return { status: 'stale' };
      // Every issue has at least one fix (liveIssueSchema).
      const fix = issue.replacements[choice] ?? issue.replacements[0] ?? issue.original;
      const result = await adapter.replace(issue.start, issue.end, fix, {
        expect: issue.original,
      });
      if (result.status === 'applied') options.onAccepted?.();
      if (result.status === 'applied' && !dead()) {
        // The edit moves the other issues and drops this one.
        syncText();
        accepted(issue.start);
        notify();
      }
      return result;
    },
    refilter() {
      if (dead()) return;
      const next = placed.filter(shown);
      if (next.length === placed.length) return;
      placed = next;
      notify();
    },
    clear() {
      if (!dead()) wipe();
    },
    destroy,
    get destroyed() {
      return destroyed;
    },
  };
  return field;
}
