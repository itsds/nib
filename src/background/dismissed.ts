import { DISMISS_TTL_DAYS, MAX_DISMISSED, STORAGE_KEYS } from '../shared/constants';
import { DISMISS_KEY_PATTERN } from '../shared/messages';
import { type KeyValueArea, localArea } from '../shared/storage';

/**
 * Dismissed suggestions (docs/PLAN.md task 3.10, USR-02, LLM-05). Each is
 * kept by its dismiss key, a hash of the words around it, its text and its
 * fix (core/issues.ts, issueKey), with the time you dismissed it: never any
 * text (PLAN 3.10). A dismissal lasts DISMISS_TTL_DAYS. Past MAX_DISMISSED
 * the oldest go first. The check pipeline drops an issue whose key is here,
 * in every tab and after a restart.
 */

const DAY_MS = 86_400_000;

export type DismissResult = 'added' | 'exists';

export interface DismissStore {
  /** Remember a dismissal from now. 'exists' renews it. */
  add(key: string): Promise<DismissResult>;
  /** The keys dismissed now, read once per check. */
  current(): Promise<ReadonlySet<string>>;
}

export interface DismissStoreDeps {
  area?: KeyValueArea;
  now?: () => number;
  ttlDays?: number;
  max?: number;
}

export function createDismissStore({
  area = localArea(),
  now = Date.now,
  ttlDays = DISMISS_TTL_DAYS,
  max = MAX_DISMISSED,
}: DismissStoreDeps = {}): DismissStore {
  const storageKey = STORAGE_KEYS.dismissed;
  const ttlMs = ttlDays * DAY_MS;
  /** One write at a time: two quick dismissals both stay. */
  let writes: Promise<unknown> = Promise.resolve();

  /** The live entries, oldest first. Anything malformed or expired is left out. */
  async function load(at: number): Promise<Map<string, number>> {
    const stored = (await area.get(storageKey))[storageKey];
    const entries: [string, number][] = [];
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [key, time] of Object.entries(stored as Record<string, unknown>)) {
        if (!DISMISS_KEY_PATTERN.test(key) || typeof time !== 'number') continue;
        // Expired, or dated in the future by a clock that moved back: both go.
        if (!Number.isFinite(time) || time <= at - ttlMs || time > at + DAY_MS) continue;
        entries.push([key, time]);
      }
    }
    entries.sort((a, b) => a[1] - b[1]);
    return new Map(entries);
  }

  return {
    add(key) {
      const run = writes.then(async (): Promise<DismissResult> => {
        const at = now();
        const entries = await load(at);
        const result: DismissResult = entries.has(key) ? 'exists' : 'added';
        entries.delete(key);
        entries.set(key, at);
        // The oldest go first.
        const kept = [...entries].slice(-max);
        await area.set({ [storageKey]: Object.fromEntries(kept) });
        return result;
      });
      writes = run.catch(() => undefined);
      return run;
    },

    async current() {
      return new Set((await load(now())).keys());
    },
  };
}
