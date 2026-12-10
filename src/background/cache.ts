import { z } from '../shared/zod';
import { hashText } from '../core/hash';
import { CACHE_ENTRIES } from '../shared/constants';
import { issueSchema } from '../shared/messages';
import type { KeyValueArea } from '../shared/storage';

/**
 * The background side of the two-level cache (docs/PLAN.md section 3.3,
 * steps 4 and 5; task 3.2): what the model answered for a unit of text, so
 * the same paragraph is never paid for twice and its underlines don't
 * flicker between runs (LLM-05).
 *
 * Keys are hashes of everything that shapes the answer: the model and its
 * effort, the prompt version, the dialect, the formality, the style profile,
 * the text and its context. So a change to any of them in Options means the
 * next check asks the model again with the new values (USR-06). Nothing that Nib filters afterwards is part of the key
 * (categories, confidence, dictionary, dismissed issues), so changing those
 * costs nothing: the next request is answered from here.
 *
 * Entries live in memory and in `storage.session`, which stays in memory,
 * survives a service worker restart and is emptied when the browser closes
 * (PLAN 3.10, rule 6; EXT-03). Content scripts can't read it
 * (TRUSTED_CONTEXTS is the session area's default). At most CACHE_ENTRIES
 * are kept; the least recently used go first.
 */

export const CACHE_STORAGE_KEY = 'nib.checkCache';

/** The model's answer for one unit, as validated (no paragraph ID: the key says which). */
export const cachedIssueSchema = issueSchema.omit({ paragraph_id: true });
export type CachedIssue = z.infer<typeof cachedIssueSchema>;

const storedSchema = z.array(z.tuple([z.string(), z.array(cachedIssueSchema)]));

export interface CacheKeyParts {
  model: string;
  effort: string;
  promptVersion: string;
  dialect: string;
  formality: string;
  styleProfile: string;
  text: string;
  contextBefore?: string | undefined;
}

export function cacheKey(parts: CacheKeyParts): string {
  return `c${hashText(
    JSON.stringify([
      parts.model,
      parts.effort,
      parts.promptVersion,
      parts.dialect,
      parts.formality,
      hashText(parts.styleProfile),
      parts.text,
      parts.contextBefore ?? '',
    ]),
  )}`;
}

export interface CheckCache {
  get(key: string): Promise<CachedIssue[] | undefined>;
  set(entries: readonly (readonly [string, CachedIssue[]])[]): Promise<void>;
  clear(): Promise<void>;
  size(): Promise<number>;
}

export interface CheckCacheOptions {
  /** `chrome.storage.session`; memory only when absent. */
  area?: KeyValueArea;
  max?: number;
}

export function createCheckCache({
  area,
  max = CACHE_ENTRIES,
}: CheckCacheOptions = {}): CheckCache {
  let entries: Map<string, CachedIssue[]> | null = null;
  let loading: Promise<Map<string, CachedIssue[]>> | null = null;
  // Writes go one at a time, newest state last.
  let writing: Promise<unknown> = Promise.resolve();

  async function load(): Promise<Map<string, CachedIssue[]>> {
    if (entries) return entries;
    loading ??= (async () => {
      const map = new Map<string, CachedIssue[]>();
      if (area) {
        try {
          const parsed = storedSchema.safeParse(
            (await area.get(CACHE_STORAGE_KEY))[CACHE_STORAGE_KEY],
          );
          if (parsed.success)
            for (const [key, issues] of parsed.data.slice(-max)) map.set(key, issues);
        } catch {
          // An unreadable cache is an empty cache.
        }
      }
      entries = map;
      return map;
    })();
    return loading;
  }

  function persist(map: Map<string, CachedIssue[]>): Promise<void> {
    if (!area) return Promise.resolve();
    const snapshot = [...map.entries()];
    const run = writing.then(() => area.set({ [CACHE_STORAGE_KEY]: snapshot }));
    writing = run.catch(() => undefined);
    return run.catch(() => undefined);
  }

  return {
    async get(key) {
      const map = await load();
      const value = map.get(key);
      if (value === undefined) return undefined;
      map.delete(key);
      map.set(key, value);
      return value;
    },
    async set(items) {
      if (!items.length) return;
      const map = await load();
      for (const [key, issues] of items) {
        map.delete(key);
        map.set(key, issues);
      }
      while (map.size > max) map.delete(map.keys().next().value as string);
      await persist(map);
    },
    async clear() {
      const map = await load();
      map.clear();
      await persist(map);
    },
    async size() {
      return (await load()).size;
    },
  };
}
