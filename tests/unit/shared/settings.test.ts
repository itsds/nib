import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { MAX_STYLE_PROFILE_CHARS, STORAGE_KEYS } from '../../../src/shared/constants';
import {
  SETTINGS_VERSION,
  createSettingsStore,
  defaultSettings,
  migrate,
  sanitizeDictionary,
  settingsSchema,
  storedVersion,
} from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const KEY = STORAGE_KEYS.settings;

describe('settings defaults', () => {
  it('match docs/PLAN.md section 3.6', () => {
    const d = defaultSettings();
    expect(settingsSchema.safeParse(d).success).toBe(true);
    expect(d.models).toEqual({ check: 'claude-haiku-5-5', rewrite: 'claude-opus-5-5' });
    expect(d.effort).toEqual({ check: 'low', rewrite: 'medium' });
    expect(d.budget).toEqual({ dailyUsd: 1, monthlyUsd: 10, hardStop: true });
    expect(d.dialect).toBe('en-US');
    expect(d.minConfidence).toBe('high');
    expect(d.ui.debounceMs).toBe(800);
    expect(d.schemaVersion).toBe(SETTINGS_VERSION);
  });

  it('are a fresh copy every time', () => {
    const a = defaultSettings();
    a.dictionary.push('Nib');
    expect(defaultSettings().dictionary).toEqual([]);
  });
});

describe('migrate', () => {
  it('EXT-12: nothing stored yet becomes the defaults', () => {
    expect(migrate(undefined)).toEqual(defaultSettings());
    expect(migrate(null)).toEqual(defaultSettings());
    expect(migrate('garbage')).toEqual(defaultSettings());
    expect(migrate([1, 2])).toEqual(defaultSettings());
  });

  it('EXT-12: settings without a schemaVersion (version 0) are upgraded and keep the dictionary', () => {
    const old = { dictionary: ['Anthropic', 'WXT'], dialect: 'en-GB', enabled: false };
    const result = migrate(old);
    expect(result.schemaVersion).toBe(SETTINGS_VERSION);
    expect(result.dictionary).toEqual(['Anthropic', 'WXT']);
    expect(result.dialect).toBe('en-GB');
    expect(result.enabled).toBe(false);
  });

  it('EXT-12: a fresh install starts with first-run setup not done', () => {
    expect(migrate(undefined).onboarded).toBe(false);
    expect(defaultSettings().onboarded).toBe(false);
  });

  it('EXT-12: version 1 settings move to version 2 with every field kept and setup marked done', () => {
    const v1 = {
      schemaVersion: 1,
      enabled: false,
      pausedUntil: 1_900_000_000_000,
      sites: { 'https://mail.google.com': { live: false, formality: 'formal' } },
      dialect: 'en-GB',
      models: { check: 'claude-haiku-5-5', rewrite: 'claude-opus-5' },
      effort: { check: 'medium', rewrite: 'high' },
      categories: {
        spelling: true,
        grammar: true,
        punctuation: false,
        word_choice: true,
        clarity: false,
        tone: true,
      },
      minConfidence: 'medium',
      dictionary: ['Anthropic', 'Kubernetes', 'Zoë'],
      styleProfile: 'Short sentences. British spelling.',
      budget: { dailyUsd: 2.5, monthlyUsd: 30, hardStop: false },
      ui: {
        debounceMs: 1_200,
        hoverDelayMs: 400,
        showBadge: false,
        theme: 'dark',
        hideNativeSpellcheck: true,
        checkerNoticeShown: true,
      },
    };
    const result = migrate(v1);
    expect(result).toEqual({
      ...v1,
      schemaVersion: 3,
      onboarded: true,
      engine: { check: 'claude', languageToolUrl: 'http://localhost:8081' },
    });
    expect(settingsSchema.safeParse(result).success).toBe(true);
  });

  it('LTE-19: version 2 settings move to version 3: Claude checks, the default LanguageTool address, the rest kept', () => {
    const v2 = {
      ...defaultSettings(),
      schemaVersion: 2,
      onboarded: true,
      dictionary: ['Anthropic', 'Zoë'],
      dialect: 'en-GB',
      models: { check: 'claude-sonnet-5-5', rewrite: 'claude-opus-5' },
    } as Record<string, unknown>;
    delete v2.engine;
    const result = migrate(v2);
    expect(result).toEqual({
      ...v2,
      schemaVersion: 3,
      engine: { check: 'claude', languageToolUrl: 'http://localhost:8081' },
    });
  });

  it('LTE-19: version 3 settings keep their engine; an unknown engine or a bad address falls back alone', () => {
    const chosen = { check: 'hybrid', languageToolUrl: 'https://lt.example.org/api' };
    expect(migrate({ ...defaultSettings(), engine: chosen }).engine).toEqual(chosen);
    expect(
      migrate({
        ...defaultSettings(),
        engine: { check: 'gpt', languageToolUrl: chosen.languageToolUrl },
      }).engine,
    ).toEqual({ check: 'claude', languageToolUrl: chosen.languageToolUrl });
    // Plain http to another computer isn't a stored address (LTE-09).
    expect(
      migrate({
        ...defaultSettings(),
        engine: { check: 'languagetool', languageToolUrl: 'http://lt.example.org' },
      }).engine,
    ).toEqual({ check: 'languagetool', languageToolUrl: 'http://localhost:8081' });
  });

  it('EXT-12: version 0 settings go through every step to the current version', () => {
    const result = migrate({ dictionary: ['Nib'] });
    expect(result.schemaVersion).toBe(SETTINGS_VERSION);
    expect(result.onboarded).toBe(true);
    expect(result.dictionary).toEqual(['Nib']);
  });

  it('EXT-12: version 2 settings keep their setup state', () => {
    expect(migrate({ schemaVersion: 2, onboarded: false }).onboarded).toBe(false);
    expect(migrate({ schemaVersion: 2, onboarded: true }).onboarded).toBe(true);
    expect(migrate({ schemaVersion: 2, onboarded: 'yes' }).onboarded).toBe(false);
  });

  it('EXT-12: an invalid field falls back to its default without resetting the others', () => {
    const result = migrate({
      schemaVersion: 1,
      dialect: 'xx-XX',
      models: { check: 'has spaces in it', rewrite: 'claude-opus-5-5-custom' },
      ui: { debounceMs: 99_999, theme: 'dark' },
      budget: { dailyUsd: -5, monthlyUsd: 25, hardStop: false },
      dictionary: ['Kubernetes'],
    });
    expect(result.dialect).toBe('en-US');
    expect(result.models).toEqual({ check: 'claude-haiku-5-5', rewrite: 'claude-opus-5-5-custom' });
    expect(result.ui.debounceMs).toBe(800);
    expect(result.ui.theme).toBe('dark');
    expect(result.budget).toEqual({ dailyUsd: 1, monthlyUsd: 25, hardStop: false });
    expect(result.dictionary).toEqual(['Kubernetes']);
  });

  it('EXT-12: a damaged dictionary keeps every real word', () => {
    const result = migrate({
      schemaVersion: 1,
      dictionary: ['  Nib  ', 'nib', '', null, 42, { word: 'x' }, 'GraphQL', 'graphql', 'Zoë'],
    });
    expect(result.dictionary).toEqual(['Nib', '42', 'GraphQL', 'Zoë']);
  });

  it('EXT-12: a dictionary saved as text, one word per line, is kept', () => {
    expect(migrate({ dictionary: 'Anthropic\r\nClaude\n\nPreact' }).dictionary).toEqual([
      'Anthropic',
      'Claude',
      'Preact',
    ]);
  });

  it('EXT-12: a migration never truncates a dictionary, even above the 5,000-word cap', () => {
    const words = Array.from({ length: 6_000 }, (_, i) => `word${i}`);
    expect(migrate({ schemaVersion: 1, dictionary: words }).dictionary).toHaveLength(6_000);
  });

  it('EXT-12: settings from a newer Nib keep every field this version knows', () => {
    const result = migrate({
      schemaVersion: 7,
      dictionary: ['Nib'],
      dialect: 'en-AU',
      someFutureField: { x: 1 },
    });
    expect(result.dictionary).toEqual(['Nib']);
    expect(result.dialect).toBe('en-AU');
    expect(result).not.toHaveProperty('someFutureField');
  });

  it('EXT-12: invalid site entries are dropped, valid ones keep their settings', () => {
    const result = migrate({
      sites: {
        'https://mail.google.com': { live: false, formality: 'formal' },
        'https://claude.ai': { formality: 'nope' },
        'not an origin': { live: true, formality: 'casual' },
        'https://example.com': 'yes',
      },
    });
    expect(result.sites).toEqual({
      'https://mail.google.com': { live: false, formality: 'formal' },
      'https://claude.ai': { live: true, formality: 'neutral' },
    });
  });

  it('EXT-12: a style profile that is too long keeps its start instead of being wiped', () => {
    const long = 'a'.repeat(MAX_STYLE_PROFILE_CHARS + 50);
    expect(migrate({ styleProfile: long }).styleProfile).toHaveLength(MAX_STYLE_PROFILE_CHARS);
    expect(migrate({ styleProfile: 12 }).styleProfile).toBe('');
  });

  it('PRV-03: an API key slipped into the settings object is dropped', () => {
    const result = migrate({ apiKey: 'sk-ant-should-never-be-here', dictionary: [] });
    expect(JSON.stringify(result)).not.toContain('sk-ant');
  });

  it('EXT-12: property: migrating never loses a dictionary word', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string()),
        fc.dictionary(fc.string(), fc.jsonValue()),
        fc.option(fc.integer({ min: -2, max: 5 }), { nil: undefined }),
        (dictionary, junk, version) => {
          const result = migrate({ ...junk, schemaVersion: version, dictionary });
          const kept = new Set(result.dictionary.map((w) => w.toLocaleLowerCase()));
          for (const word of dictionary) {
            if (word.trim()) expect(kept.has(word.trim().toLocaleLowerCase())).toBe(true);
          }
        },
      ),
    );
  });

  it('EXT-12: property: migrate always returns valid settings and is idempotent', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (raw) => {
        const once = migrate(raw);
        expect(settingsSchema.safeParse(once).success).toBe(true);
        expect(migrate(once)).toEqual(once);
      }),
    );
  });
});

describe('sanitizeDictionary and storedVersion', () => {
  it('handle unexpected shapes', () => {
    expect(sanitizeDictionary(undefined)).toEqual([]);
    expect(sanitizeDictionary({ Nib: true })).toEqual([]);
    expect(sanitizeDictionary([Number.NaN, Infinity, 'ok'])).toEqual(['ok']);
    expect(storedVersion({ schemaVersion: 1.5 })).toBe(0);
    expect(storedVersion({ schemaVersion: -1 })).toBe(0);
    expect(storedVersion({ schemaVersion: 3 })).toBe(3);
    expect(storedVersion('x')).toBe(0);
  });
});

describe('settings store', () => {
  it('reads defaults when nothing is stored', async () => {
    const { area, changes } = memoryStorage();
    expect(await createSettingsStore(area, changes).get()).toEqual(defaultSettings());
  });

  it('EXT-12: migrateStored writes migrated settings once, then leaves them alone', async () => {
    const mem = memoryStorage({ [KEY]: { dictionary: ['Nib'], dialect: 'en-IN' } });
    const store = createSettingsStore(mem.area, mem.changes);
    expect(await store.migrateStored()).toEqual({ changed: true });
    const saved = mem.data.get(KEY) as Record<string, unknown>;
    expect(saved.schemaVersion).toBe(SETTINGS_VERSION);
    expect(saved.dictionary).toEqual(['Nib']);
    expect(await store.migrateStored()).toEqual({ changed: false });
  });

  it('EXT-12: migrateStored upgrades stored version 1 settings to the current version and keeps the dictionary', async () => {
    const words = Array.from({ length: 120 }, (_, i) => `term${i}`);
    const mem = memoryStorage({
      [KEY]: { ...defaultSettings(), schemaVersion: 1, onboarded: undefined, dictionary: words },
    });
    const store = createSettingsStore(mem.area, mem.changes);
    expect(await store.migrateStored()).toEqual({ changed: true });
    const saved = mem.data.get(KEY) as Record<string, unknown>;
    expect(saved.schemaVersion).toBe(SETTINGS_VERSION);
    expect(saved.onboarded).toBe(true);
    expect(saved.dictionary).toEqual(words);
  });

  it('EXT-12: a fresh install saves the defaults with setup not done', async () => {
    const mem = memoryStorage();
    const store = createSettingsStore(mem.area, mem.changes);
    expect(await store.migrateStored()).toEqual({ changed: true });
    expect((mem.data.get(KEY) as Record<string, unknown>).onboarded).toBe(false);
  });

  it('EXT-12: migrateStored never overwrites settings written by a newer Nib', async () => {
    const newer = { schemaVersion: 9, dictionary: ['Nib'], futureField: true };
    const mem = memoryStorage({ [KEY]: newer });
    const set = vi.spyOn(mem.area, 'set');
    expect(await createSettingsStore(mem.area, mem.changes).migrateStored()).toEqual({
      changed: false,
    });
    expect(set).not.toHaveBeenCalled();
    expect(mem.data.get(KEY)).toEqual(newer);
  });

  it('update validates the whole object and saves nothing when it is invalid', async () => {
    const mem = memoryStorage();
    const store = createSettingsStore(mem.area, mem.changes);
    const next = await store.update((s) => ({ ...s, models: { ...s.models, check: 'claude-x' } }));
    expect(next.models.check).toBe('claude-x');
    expect((await store.get()).models.check).toBe('claude-x');

    await expect(
      store.update((s) => ({ ...s, models: { ...s.models, check: 'bad id!' } })),
    ).rejects.toThrow();
    expect((await store.get()).models.check).toBe('claude-x');
  });

  it('subscribe reports changes from any context and can unsubscribe', async () => {
    const mem = memoryStorage();
    const store = createSettingsStore(mem.area, mem.changes);
    const seen: string[] = [];
    const previous: (string | null)[] = [];
    const stop = store.subscribe((next, prev) => {
      seen.push(next.dialect);
      previous.push(prev?.dialect ?? null);
    });
    await store.update((s) => ({ ...s, dialect: 'en-GB' }));
    await store.update((s) => ({ ...s, dialect: 'en-CA' }));
    await mem.area.set({ unrelated: 1 });
    expect(seen).toEqual(['en-GB', 'en-CA']);
    expect(previous).toEqual([null, 'en-GB']);
    stop();
    expect(mem.listenerCount()).toBe(0);
  });

  it('subscribe ignores changes to other storage areas', () => {
    let captured: Parameters<Parameters<typeof mem.changes.addListener>[0]> | null = null;
    const mem = memoryStorage();
    const listener = vi.fn();
    const store = createSettingsStore(mem.area, {
      addListener: (l) => {
        captured = [{ [KEY]: { newValue: defaultSettings() } }, 'session'];
        l(...captured);
      },
      removeListener: () => undefined,
    });
    store.subscribe(listener);
    expect(captured).not.toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it('uses chrome.storage.local by default', async () => {
    const store = createSettingsStore();
    await store.update((s) => ({ ...s, dialect: 'en-AU' }));
    expect((await createSettingsStore().get()).dialect).toBe('en-AU');
  });
});
