/**
 * The Scheduler of one field (docs/PLAN.md section 3.3, steps 2 and 3; task
 * 3.1). It decides *when* a live check runs; what a check does is the
 * caller's `run`.
 *
 * - Every edit restarts a debounce timer (800 ms by default, TIM-05). The
 *   edit handler does nothing else: no text is read, no layout (CLAUDE.md
 *   performance rule).
 * - When the timer fires, the check runs only if no gate is closed: an IME
 *   composition (TIM-04), a hidden tab (TIM-10), being offline (NET-05),
 *   a pause (USR-05), the budget (NET-07), or live checking being off. A
 *   closed gate keeps the edit pending; `resume()` runs it once the gate
 *   opens (compositionend, visibilitychange, online, new settings).
 * - Leaving the field runs a pending check at once (flush on blur).
 * - At most one check runs and one waits (TIM-05). A check that waits reads
 *   the text when it starts, so the newest edit always replaces the queued
 *   one.
 * - `cancel()` aborts the running check and forgets pending edits (the
 *   message was sent, the field was cleared or removed: TIM-09, FLD-13).
 *
 * Each check is a numbered *ticket*. A result is applied only to the
 * paragraphs it was asked for, as they are when it arrives, and a ticket
 * older than an accepted fix in a paragraph is discarded there (TIM-16):
 * see `ParagraphVersions`.
 */

/** Why a check can't run now. */
export type Gate = 'composing' | 'hidden' | 'offline' | 'paused' | 'budget' | 'off';

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface SchedulerOptions {
  /** The debounce, read at every edit (it is a setting, 400–2,000 ms). */
  debounceMs: () => number;
  /** The first closed gate, or null when a check may run. Asked before every run. */
  blocked: () => Gate | null;
  /** One check. `ticket` numbers it; the signal aborts it. Errors are the caller's to handle. */
  run: (ticket: number, signal: AbortSignal) => Promise<void>;
  timers?: Timers;
}

export interface SchedulerState {
  /** Edits not checked yet. */
  pending: boolean;
  /** The debounce timer is running. */
  waiting: boolean;
  running: boolean;
  /** A check waits for the running one to end. */
  queued: boolean;
  /** Why the pending edits wait, if a gate is closed. */
  blocked: Gate | null;
  /** Tickets handed out so far. */
  tickets: number;
}

export interface Scheduler {
  /** The field changed. While `composing`, nothing runs until the composition ends (TIM-04). */
  edited(composing?: boolean): void;
  /** Check soon without an edit: a field focused for the first time, or new settings. */
  request(delayMs?: number): void;
  /** The field lost focus: run a pending check now. */
  flush(): void;
  /** A gate may have opened: run pending edits whose timer already fired. */
  resume(): void;
  /** Abort the running check and forget pending edits. */
  cancel(): void;
  destroy(): void;
  state(): SchedulerState;
}

export function createScheduler(options: SchedulerOptions): Scheduler {
  const timers = options.timers ?? realTimers;
  let pending = false;
  let composing = false;
  let timer: unknown = null;
  let running: AbortController | null = null;
  let queued = false;
  let tickets = 0;
  let destroyed = false;

  function stopTimer(): void {
    if (timer === null) return;
    timers.clear(timer);
    timer = null;
  }

  function startTimer(ms: number): void {
    stopTimer();
    timer = timers.set(() => {
      timer = null;
      tryRun();
    }, ms);
  }

  function tryRun(): void {
    if (destroyed || !pending || composing || timer !== null) return;
    if (options.blocked() !== null) return;
    if (running) {
      queued = true;
      return;
    }
    pending = false;
    queued = false;
    tickets += 1;
    const controller = new AbortController();
    running = controller;
    void options
      .run(tickets, controller.signal)
      .catch(() => undefined)
      .finally(() => {
        if (running === controller) running = null;
        if (queued && !destroyed) {
          queued = false;
          tryRun();
        }
      });
  }

  return {
    edited(isComposing = false) {
      if (destroyed) return;
      pending = true;
      composing = isComposing;
      if (composing) {
        // TIM-04: nothing runs while you compose; compositionend is an edit too.
        stopTimer();
        return;
      }
      startTimer(options.debounceMs());
    },
    request(delayMs = options.debounceMs()) {
      if (destroyed) return;
      pending = true;
      if (composing) return;
      if (delayMs <= 0) {
        stopTimer();
        tryRun();
      } else if (timer === null) {
        startTimer(delayMs);
      }
    },
    flush() {
      if (destroyed || composing) return;
      stopTimer();
      tryRun();
    },
    resume() {
      tryRun();
    },
    cancel() {
      stopTimer();
      pending = false;
      queued = false;
      running?.abort();
      running = null;
    },
    destroy() {
      this.cancel();
      destroyed = true;
    },
    state() {
      return {
        pending,
        waiting: timer !== null,
        running: running !== null,
        queued,
        blocked: pending ? (composing ? 'composing' : options.blocked()) : null,
        tickets,
      };
    },
  };
}

/**
 * Per-paragraph versions (TIM-05, TIM-16). Paragraph IDs come from their text
 * (core/segment.ts), so an edit gives a paragraph a new ID and results for
 * the old ID are re-anchored or dropped. Nib's own edits are different: when
 * you accept a fix, the accept wins, and every check that was already
 * running for that paragraph is discarded there, whatever it found.
 */
export class ParagraphVersions {
  /** Paragraph ID -> the newest ticket that was running when a fix was accepted in it. */
  readonly #acceptedDuring = new Map<string, number>();

  /** A fix was accepted in these paragraphs while tickets up to `lastTicket` were out. */
  accepted(paragraphIds: Iterable<string>, lastTicket: number): void {
    for (const id of paragraphIds) {
      this.#acceptedDuring.set(id, Math.max(lastTicket, this.#acceptedDuring.get(id) ?? 0));
    }
  }

  /** May a result of `ticket` be applied to the paragraph `paragraphId`? */
  current(paragraphId: string, ticket: number): boolean {
    const until = this.#acceptedDuring.get(paragraphId);
    return until === undefined || ticket > until;
  }

  /** No check is running any more: nothing old can arrive. */
  settle(): void {
    this.#acceptedDuring.clear();
  }

  get size(): number {
    return this.#acceptedDuring.size;
  }
}
