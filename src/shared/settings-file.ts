import { z } from './zod';
import { MAX_DICTIONARY_ENTRIES } from './constants';
import { isRecord } from './guards';
import { apiKeySchema, dictionaryWordSchema } from './messages';
import { type Settings, migrateStrict } from './settings';

/**
 * Export and import of settings (docs/PLAN.md task 4.8, EXT-06): a JSON
 * file with your settings and, only if you tick it, your API key. The file
 * is built and read again in the background; an import is checked whole
 * and refused, with the reasons, if anything in it is wrong, unknown, or
 * from a newer Nib.
 */

export const FILE_FORMAT = 'nib-settings';
/** The file's own version; the settings inside carry their schemaVersion. */
export const FILE_VERSION = 1;
/** A settings file larger than this is not one (a full dictionary is about 350 KB). */
export const MAX_FILE_BYTES = 2_000_000;
/** More sites than anyone types into. */
export const MAX_IMPORTED_SITES = 200;

const fileSchema = z
  .object({
    format: z.literal(FILE_FORMAT),
    version: z.number().int().positive(),
    exportedAt: z.string().max(40).optional(),
    settings: z.unknown(),
    apiKey: apiKeySchema.optional(),
  })
  .strict();

export interface SettingsFile {
  settings: Settings;
  /** Only when you ticked "Include my API key" on export. */
  apiKey?: string;
}

export type ParseResult =
  | ({ ok: true } & SettingsFile)
  | { ok: false; reason: 'not-json' | 'not-nib' | 'newer' | 'too-large' }
  | { ok: false; reason: 'invalid'; problems: string[] };

/** What to tell you about a file that was refused. */
export function describeRefusal(result: Extract<ParseResult, { ok: false }>): string {
  switch (result.reason) {
    case 'not-json':
    case 'not-nib':
      return "This isn't a Nib settings file. Nothing was changed.";
    case 'newer':
      return 'This file comes from a newer version of Nib. Update Nib, then import it. Nothing was changed.';
    case 'too-large':
      return 'This file is too large to be a Nib settings file. Nothing was changed.';
    case 'invalid': {
      const shown = result.problems.slice(0, 5);
      const more = result.problems.length - shown.length;
      return [
        'This settings file has problems, so nothing was changed:',
        ...shown.map((p) => `• ${p}`),
        ...(more > 0 ? [`• and ${more} more`] : []),
      ].join('\n');
    }
  }
}

/** The file's text. `pausedUntil` is not carried over: a pause belongs to this browser. */
export function buildSettingsFile(settings: Settings, now: number, apiKey?: string): string {
  const file = {
    format: FILE_FORMAT,
    version: FILE_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: { ...settings, pausedUntil: null },
    ...(apiKey ? { apiKey } : {}),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Read a settings file, strictly. */
export function parseSettingsFile(text: string): ParseResult {
  if (text.length > MAX_FILE_BYTES) return { ok: false, reason: 'too-large' };
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  if (!isRecord(raw) || raw.format !== FILE_FORMAT) return { ok: false, reason: 'not-nib' };
  if (typeof raw.version === 'number' && raw.version > FILE_VERSION) {
    return { ok: false, reason: 'newer' };
  }
  const file = fileSchema.safeParse(raw);
  if (!file.success) {
    return {
      ok: false,
      reason: 'invalid',
      // Paths and messages only: a rejected API key is never echoed back.
      problems: file.error.issues.map(
        (i) => `${i.path.map(String).join('.') || 'file'}: ${i.message}`,
      ),
    };
  }
  const settings = migrateStrict(file.data.settings);
  if (!settings.ok) {
    return settings.reason === 'newer'
      ? { ok: false, reason: 'newer' }
      : { ok: false, reason: 'invalid', problems: settings.problems };
  }
  const problems: string[] = [];
  const { dictionary, sites } = settings.settings;
  if (dictionary.length > MAX_DICTIONARY_ENTRIES) {
    problems.push(`settings.dictionary: more than ${MAX_DICTIONARY_ENTRIES} entries`);
  }
  dictionary.forEach((word, index) => {
    if (!dictionaryWordSchema.safeParse(word).success) {
      problems.push(`settings.dictionary.${index}: not a word or short phrase`);
    }
  });
  if (Object.keys(sites).length > MAX_IMPORTED_SITES) {
    problems.push(`settings.sites: more than ${MAX_IMPORTED_SITES} sites`);
  }
  if (problems.length) return { ok: false, reason: 'invalid', problems };
  return {
    ok: true,
    settings: { ...settings.settings, pausedUntil: null },
    ...(file.data.apiKey ? { apiKey: file.data.apiKey } : {}),
  };
}
