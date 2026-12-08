import type { Logger } from '../shared/log';
import type { KeyValueArea } from '../shared/storage';

/**
 * The diagnostics buffer across service worker restarts (docs/PLAN.md task
 * 4.7). The background's log ring (metadata only, PLAN 3.10 rule 6) is
 * kept in `storage.session`: in memory, emptied when the browser closes,
 * out of reach of content scripts. Writes are batched.
 */

export const DIAGNOSTICS_KEY = 'nib.diagnostics';
/** Entries written within this long of each other are saved together. */
export const SAVE_DELAY_MS = 1_000;

export interface DiagnosticsDeps {
  log: Logger;
  area: KeyValueArea;
  setTimer?: (fn: () => void, ms: number) => unknown;
}

export interface Diagnostics {
  /** Put the saved entries back before the ones written since this worker started. */
  load(): Promise<void>;
  /** Save now (tests, and before a clear is answered). */
  flush(): Promise<void>;
}

export function createDiagnostics({
  log,
  area,
  setTimer = (fn, ms) => setTimeout(fn, ms),
}: DiagnosticsDeps): Diagnostics {
  let loaded = false;
  let pending = false;
  let writing: Promise<unknown> = Promise.resolve();

  function save(): Promise<void> {
    pending = false;
    const run = writing.then(() => area.set({ [DIAGNOSTICS_KEY]: log.entries() }));
    writing = run.catch(() => undefined);
    return run.catch(() => undefined);
  }

  log.subscribe(() => {
    // Until the saved entries are back, saving would overwrite them.
    if (!loaded || pending) return;
    pending = true;
    setTimer(() => void save(), SAVE_DELAY_MS);
  });

  return {
    async load() {
      if (loaded) return;
      try {
        log.restore((await area.get(DIAGNOSTICS_KEY))[DIAGNOSTICS_KEY]);
      } catch {
        // Nothing saved, or it can't be read: start from what this worker wrote.
      }
      loaded = true;
      await save();
    },
    flush: save,
  };
}
