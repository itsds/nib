import { z } from './zod';
import {
  BUDGET_DEFAULTS,
  DEBOUNCE_MAX_MS,
  DEBOUNCE_MIN_MS,
  DEBOUNCE_MS,
  DEFAULT_MODELS,
  HOVER_OPEN_MS,
  MAX_STYLE_PROFILE_CHARS,
  STORAGE_KEYS,
} from './constants';
import {
  CHECK_ENGINES,
  type CheckEngine,
  DEFAULT_LANGUAGETOOL_URL,
  languageToolUrlSchema,
} from './engine-settings';
import { MODEL_ID_RE, isOrigin, isRecord } from './guards';
import {
  type KeyValueArea,
  type StorageChangeEvent,
  type StorageChangeListener,
  localArea,
  storageChanges,
} from './storage';

/** Settings schema (docs/PLAN.md section 3.6). The API key is never part of it. */
export const SETTINGS_VERSION = 3;

export const DIALECTS = ['en-US', 'en-GB', 'en-IN', 'en-AU', 'en-CA'] as const;
export const CATEGORIES = [
  'spelling',
  'grammar',
  'punctuation',
  'word_choice',
  'clarity',
  'tone',
] as const;
export const FORMALITIES = ['casual', 'neutral', 'formal'] as const;

export type Dialect = (typeof DIALECTS)[number];
export type Category = (typeof CATEGORIES)[number];
export type Formality = (typeof FORMALITIES)[number];

export const modelIdSchema = z.string().trim().regex(MODEL_ID_RE, 'Not a valid model ID');

export const siteSettingsSchema = z.object({
  live: z.boolean(),
  formality: z.enum(FORMALITIES),
});

export const settingsSchema = z.object({
  schemaVersion: z.literal(SETTINGS_VERSION),
  /** First-run setup finished or skipped (task 4.1, version 2). */
  onboarded: z.boolean(),
  enabled: z.boolean(),
  pausedUntil: z.number().int().nonnegative().nullable(),
  sites: z.record(z.string().refine(isOrigin, 'Not an origin'), siteSettingsSchema),
  dialect: z.enum(DIALECTS),
  models: z.object({ check: modelIdSchema, rewrite: modelIdSchema }),
  effort: z.object({
    check: z.enum(['low', 'medium']),
    rewrite: z.enum(['low', 'medium', 'high']),
  }),
  /**
   * The live-check engine and your LanguageTool server (version 3, Phase 6c).
   * Rewrites always use Claude.
   */
  engine: z.object({
    check: z.enum(CHECK_ENGINES),
    languageToolUrl: languageToolUrlSchema,
  }),
  categories: z.object({
    spelling: z.boolean(),
    grammar: z.boolean(),
    punctuation: z.boolean(),
    word_choice: z.boolean(),
    clarity: z.boolean(),
    tone: z.boolean(),
  }),
  minConfidence: z.enum(['high', 'medium']),
  /** Case-insensitive match. The 5,000-entry cap applies when adding words, never in migrations (EXT-12). */
  dictionary: z.array(z.string()),
  styleProfile: z.string().max(MAX_STYLE_PROFILE_CHARS),
  budget: z.object({
    dailyUsd: z.number().min(0).max(1_000),
    monthlyUsd: z.number().min(0).max(10_000),
    hardStop: z.boolean(),
  }),
  ui: z.object({
    debounceMs: z.number().int().min(DEBOUNCE_MIN_MS).max(DEBOUNCE_MAX_MS),
    hoverDelayMs: z.number().int().min(0).max(5_000),
    showBadge: z.boolean(),
    theme: z.enum(['auto', 'light', 'dark']),
    hideNativeSpellcheck: z.boolean(),
    /** The one-time notice about another checker on the page was shown (FLD-20). */
    checkerNoticeShown: z.boolean(),
  }),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SiteSettings = z.infer<typeof siteSettingsSchema>;

export function defaultSettings(): Settings {
  return {
    schemaVersion: SETTINGS_VERSION,
    onboarded: false,
    enabled: true,
    pausedUntil: null,
    sites: {},
    dialect: 'en-US',
    models: { check: DEFAULT_MODELS.check, rewrite: DEFAULT_MODELS.rewrite },
    effort: { check: 'low', rewrite: 'medium' },
    engine: defaultEngine(),
    categories: {
      spelling: true,
      grammar: true,
      punctuation: true,
      word_choice: true,
      clarity: true,
      tone: true,
    },
    minConfidence: 'high',
    dictionary: [],
    styleProfile: '',
    budget: {
      dailyUsd: BUDGET_DEFAULTS.dailyUsd,
      monthlyUsd: BUDGET_DEFAULTS.monthlyUsd,
      hardStop: true,
    },
    ui: {
      debounceMs: DEBOUNCE_MS,
      hoverDelayMs: HOVER_OPEN_MS,
      showBadge: true,
      theme: 'auto',
      hideNativeSpellcheck: false,
      checkerNoticeShown: false,
    },
  };
}

export function defaultEngine(): { check: CheckEngine; languageToolUrl: string } {
  return { check: 'claude', languageToolUrl: DEFAULT_LANGUAGETOOL_URL };
}

const DEFAULT_SITE: SiteSettings = { live: true, formality: 'neutral' };

// ---------------------------------------------------------------------------
// Migrations
// ---------------------------------------------------------------------------

type RawSettings = Record<string, unknown>;

/**
 * One step per version: MIGRATIONS[n] turns version n into version n + 1.
 * Each step must carry the dictionary forward unchanged (EXT-12).
 */
const MIGRATIONS: Readonly<Record<number, (old: RawSettings) => RawSettings>> = {
  // Version 0: anything saved without a schemaVersion (pre-release builds). Same field names as v1.
  0: (old) => ({ ...old, schemaVersion: 1 }),
  // Version 2 (Phase 4) adds `onboarded`. Settings saved by an earlier Nib were
  // set up already: first-run setup isn't offered again.
  1: (old) => ({ ...old, schemaVersion: 2, onboarded: true }),
  // Version 3 (Phase 6c) adds the live-check engine: Claude, as before, and
  // LanguageTool's default address (LTE-19).
  2: (old) => ({ ...old, schemaVersion: 3, engine: defaultEngine() }),
};

/** The version a stored value claims, or 0 when it has none. */
export function storedVersion(raw: unknown): number {
  if (!isRecord(raw)) return 0;
  const v = raw.schemaVersion;
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;
}

/** Run the migration steps from the version `raw` claims to the current one. */
function upgrade(raw: RawSettings): RawSettings {
  let obj: RawSettings = { ...raw };
  for (let version = storedVersion(raw); version < SETTINGS_VERSION; version += 1) {
    const step = MIGRATIONS[version];
    if (step) obj = step(obj);
  }
  return obj;
}

export type StrictResult =
  | { ok: true; settings: Settings }
  | { ok: false; reason: 'newer' }
  | { ok: false; reason: 'invalid'; problems: string[] };

/**
 * Settings from an imported file (task 4.8): migrated like stored settings,
 * then checked whole. Nothing falls back to a default: one bad or unknown
 * field and the file is refused, with where the problems are.
 */
export function migrateStrict(raw: unknown): StrictResult {
  if (!isRecord(raw))
    return { ok: false, reason: 'invalid', problems: ['settings: not an object'] };
  if (storedVersion(raw) > SETTINGS_VERSION) return { ok: false, reason: 'newer' };
  const parsed = settingsSchema.strict().safeParse(upgrade(raw));
  if (parsed.success) return { ok: true, settings: parsed.data };
  return {
    ok: false,
    reason: 'invalid',
    problems: parsed.error.issues.map((issue) =>
      ['settings', ...issue.path.map(String)].join('.').concat(`: ${issue.message}`),
    ),
  };
}

/**
 * Turn anything found in storage into valid Settings. Runs on every startup
 * and on every read. Unknown or invalid fields fall back to their defaults one
 * by one (a deep merge), so one bad value never resets the rest. The
 * dictionary is never wiped (EXT-12).
 */
export function migrate(raw: unknown): Settings {
  // Nothing stored (a fresh install) or nothing usable: the defaults, setup not done.
  if (!isRecord(raw)) return defaultSettings();
  return sanitize(upgrade(raw));
}

function pick<T>(schema: z.ZodType<T>, value: unknown, fallback: T): T {
  const result = schema.safeParse(value);
  return result.success ? result.data : fallback;
}

function mergeObject<T extends object>(
  shape: { [K in keyof T]: z.ZodType<T[K]> },
  value: unknown,
  fallback: T,
): T {
  const source = isRecord(value) ? value : {};
  const out = { ...fallback };
  for (const key of Object.keys(fallback) as (keyof T & string)[]) {
    out[key] = pick(shape[key], source[key], fallback[key]);
  }
  return out;
}

/** Keep every word: trim, drop empties and case-insensitive duplicates. Older text formats are split by line. */
export function sanitizeDictionary(value: unknown): string[] {
  let items: unknown[] = [];
  if (Array.isArray(value)) items = value;
  else if (typeof value === 'string') items = value.split(/\r?\n/);

  const seen = new Set<string>();
  const words: string[] = [];
  for (const item of items) {
    let word = '';
    if (typeof item === 'string') word = item.trim();
    else if (typeof item === 'number' && Number.isFinite(item)) word = String(item);
    if (!word) continue;
    const key = word.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words;
}

function sanitizeSites(value: unknown): Record<string, SiteSettings> {
  const sites: Record<string, SiteSettings> = {};
  if (!isRecord(value)) return sites;
  for (const [origin, site] of Object.entries(value)) {
    if (!isOrigin(origin) || !isRecord(site)) continue;
    sites[origin] = mergeObject(siteSettingsSchema.shape, site, DEFAULT_SITE);
  }
  return sites;
}

function sanitize(src: RawSettings): Settings {
  const d = defaultSettings();
  const s = settingsSchema.shape;
  const style = typeof src.styleProfile === 'string' ? src.styleProfile : d.styleProfile;
  return settingsSchema.parse({
    schemaVersion: SETTINGS_VERSION,
    onboarded: pick(s.onboarded, src.onboarded, d.onboarded),
    enabled: pick(s.enabled, src.enabled, d.enabled),
    pausedUntil: pick(s.pausedUntil, src.pausedUntil, d.pausedUntil),
    sites: sanitizeSites(src.sites),
    dialect: pick(s.dialect, src.dialect, d.dialect),
    models: mergeObject(s.models.shape, src.models, d.models),
    effort: mergeObject(s.effort.shape, src.effort, d.effort),
    engine: mergeObject(s.engine.shape, src.engine, d.engine),
    categories: mergeObject(s.categories.shape, src.categories, d.categories),
    minConfidence: pick(s.minConfidence, src.minConfidence, d.minConfidence),
    dictionary: sanitizeDictionary(src.dictionary),
    // Too long: keep the start rather than losing what you wrote.
    styleProfile: style.slice(0, MAX_STYLE_PROFILE_CHARS),
    budget: mergeObject(s.budget.shape, src.budget, d.budget),
    ui: mergeObject(s.ui.shape, src.ui, d.ui),
  });
}

// ---------------------------------------------------------------------------
// Storage wrapper
// ---------------------------------------------------------------------------

export interface SettingsStore {
  get(): Promise<Settings>;
  /** Apply a change. Throws a ZodError (nothing is saved) if the result is invalid. */
  update(change: (current: Settings) => Settings): Promise<Settings>;
  /** Run migrations on what is stored and save the result. Called on install, update and browser start. */
  migrateStored(): Promise<{ changed: boolean }>;
  /** Called with the new settings whenever any context changes them. Returns an unsubscribe function. */
  subscribe(listener: (next: Settings, previous: Settings | null) => void): () => void;
}

export function createSettingsStore(
  area: KeyValueArea = localArea(),
  changes: StorageChangeEvent = storageChanges(),
): SettingsStore {
  const key = STORAGE_KEYS.settings;

  async function readRaw(): Promise<unknown> {
    const items = await area.get(key);
    return items[key];
  }

  async function get(): Promise<Settings> {
    return migrate(await readRaw());
  }

  return {
    get,

    async update(change) {
      const next = settingsSchema.parse(change(await get()));
      await area.set({ [key]: next });
      return next;
    },

    async migrateStored() {
      const raw = await readRaw();
      // Settings written by a newer Nib (after a downgrade) are read safely but never overwritten.
      if (storedVersion(raw) > SETTINGS_VERSION) return { changed: false };
      const migrated = migrate(raw);
      const changed = JSON.stringify(raw) !== JSON.stringify(migrated);
      if (changed) await area.set({ [key]: migrated });
      return { changed };
    },

    subscribe(listener) {
      const onChanged: StorageChangeListener = (changed, areaName) => {
        const change = changed[key];
        if (areaName !== 'local' || !change) return;
        listener(
          migrate(change.newValue),
          change.oldValue === undefined ? null : migrate(change.oldValue),
        );
      };
      changes.addListener(onChanged);
      return () => changes.removeListener(onChanged);
    },
  };
}
