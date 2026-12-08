import { describe, expect, it } from 'vitest';
import {
  CACHE_STORAGE_KEY,
  type CachedIssue,
  cacheKey,
  createCheckCache,
} from '../../../src/background/cache';
import { memoryStorage } from '../../helpers/memory-storage';

const ISSUE: CachedIssue = {
  original: 'teh',
  replacements: ['the'],
  context_before: '',
  context_after: 'cat',
  category: 'spelling',
  explanation: 'Misspelt word.',
  confidence: 'high',
};

const PARTS = {
  model: 'claude-haiku-5-5',
  effort: 'low',
  promptVersion: 'check-1',
  dialect: 'en-US',
  formality: 'neutral',
  styleProfile: '',
  text: 'teh cat sat on the mat.',
};

describe('cacheKey', () => {
  it('USR-06: changes with everything that shapes the answer, and holds no text (PLAN 3.10)', () => {
    const base = cacheKey(PARTS);
    expect(base).not.toContain('cat');
    for (const patch of [
      { model: 'claude-sonnet-5-5' },
      { effort: 'medium' },
      { promptVersion: 'check-2' },
      { dialect: 'en-GB' },
      { formality: 'casual' },
      { styleProfile: 'Short sentences.' },
      { text: 'teh dog sat on the mat.' },
      { contextBefore: 'Earlier sentence.' },
    ]) {
      expect(cacheKey({ ...PARTS, ...patch }), JSON.stringify(patch)).not.toBe(base);
    }
    expect(cacheKey({ ...PARTS })).toBe(base);
  });
});

describe('background check cache', () => {
  it('LLM-05: the same paragraph is answered from the cache with the same issues', async () => {
    const cache = createCheckCache();
    const key = cacheKey(PARTS);
    expect(await cache.get(key)).toBeUndefined();
    await cache.set([[key, [ISSUE]]]);
    expect(await cache.get(key)).toEqual([ISSUE]);
    expect(await cache.size()).toBe(1);
  });

  it('keeps at most `max` entries; the least recently used go first', async () => {
    const cache = createCheckCache({ max: 2 });
    await cache.set([['a', []]]);
    await cache.set([['b', []]]);
    await cache.get('a');
    await cache.set([['c', [ISSUE]]]);
    expect(await cache.get('b')).toBeUndefined();
    expect(await cache.get('a')).toEqual([]);
    expect(await cache.get('c')).toEqual([ISSUE]);
  });

  it('EXT-01: survives a service worker restart through storage.session', async () => {
    const session = memoryStorage();
    const first = createCheckCache({ area: session.area });
    await first.set([['a', [ISSUE]]]);
    const second = createCheckCache({ area: session.area });
    expect(await second.get('a')).toEqual([ISSUE]);
    await second.clear();
    expect(await createCheckCache({ area: session.area }).size()).toBe(0);
  });

  it('an unreadable stored cache is an empty cache', async () => {
    const session = memoryStorage({ [CACHE_STORAGE_KEY]: { not: 'a list' } });
    expect(await createCheckCache({ area: session.area }).size()).toBe(0);
    const broken = {
      get: () => Promise.reject(new Error('gone')),
      set: () => Promise.reject(new Error('gone')),
      remove: () => Promise.resolve(),
    };
    const cache = createCheckCache({ area: broken });
    await cache.set([['a', []]]);
    expect(await cache.get('a')).toEqual([]);
  });

  it('stores only the newest entries when loading more than it keeps', async () => {
    const session = memoryStorage({
      [CACHE_STORAGE_KEY]: [
        ['a', []],
        ['b', []],
        ['c', []],
      ],
    });
    const cache = createCheckCache({ area: session.area, max: 2 });
    expect(await cache.size()).toBe(2);
    expect(await cache.get('a')).toBeUndefined();
    await cache.set([]);
  });
});
