import { describe, expect, it } from 'vitest';
import {
  FILE_FORMAT,
  FILE_VERSION,
  MAX_FILE_BYTES,
  type ParseResult,
  buildSettingsFile,
  describeRefusal,
  parseSettingsFile,
} from '../../../src/shared/settings-file';
import { SETTINGS_VERSION, defaultSettings, migrateStrict } from '../../../src/shared/settings';

const KEY = 'sk-ant-api03-SECRETSECRETSECRET_abc-123';
const NOW = Date.UTC(2026, 11, 8, 12);

function mine() {
  return {
    ...defaultSettings(),
    onboarded: true,
    pausedUntil: NOW + 60_000,
    dictionary: ['Kubernetes', 'Anthropic'],
    styleProfile: 'Short sentences.',
    dialect: 'en-GB' as const,
    sites: { 'https://mail.google.com': { live: true, formality: 'formal' as const } },
    budget: { dailyUsd: 2, monthlyUsd: 20, hardStop: false },
  };
}

function file(settings: unknown, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, settings, ...extra });
}

function refused(result: ParseResult) {
  if (result.ok) throw new Error('expected a refusal');
  return result;
}

describe('settings file (task 4.8, EXT-06)', () => {
  it('round-trips; the pause stays behind; the key is in the file only when asked', () => {
    const text = buildSettingsFile(mine(), NOW);
    expect(text).not.toContain('sk-ant');
    expect(JSON.parse(text)).toMatchObject({
      format: 'nib-settings',
      version: 1,
      exportedAt: '2026-12-08T12:00:00.000Z',
    });
    const back = parseSettingsFile(text);
    expect(back).toEqual({ ok: true, settings: { ...mine(), pausedUntil: null } });

    const withKey = parseSettingsFile(buildSettingsFile(mine(), NOW, KEY));
    expect(withKey).toMatchObject({ ok: true, apiKey: KEY });
    // A byte-order mark from an editor is fine.
    expect(parseSettingsFile(`\uFEFF${text}`).ok).toBe(true);
  });

  it('EXT-12: a file from an older Nib is migrated (settings version 1)', () => {
    const v1: Record<string, unknown> = { ...mine(), schemaVersion: 1 };
    delete v1.onboarded;
    const result = parseSettingsFile(file(v1));
    expect(result).toMatchObject({
      ok: true,
      settings: { schemaVersion: SETTINGS_VERSION, onboarded: true },
    });
    expect(result.ok && result.settings.dictionary).toEqual(['Kubernetes', 'Anthropic']);
  });

  it('LTE-19: a version 2 file gets the default engine; a version 3 file carries its engine both ways', () => {
    const v2: Record<string, unknown> = { ...mine(), schemaVersion: 2 };
    delete v2.engine;
    const old = parseSettingsFile(file(v2));
    expect(old.ok && old.settings.engine).toEqual({
      check: 'claude',
      languageToolUrl: 'http://localhost:8081',
    });
    const engine = { check: 'languagetool' as const, languageToolUrl: 'http://127.0.0.1:8010' };
    const back = parseSettingsFile(buildSettingsFile({ ...mine(), engine }, NOW));
    expect(back.ok && back.settings.engine).toEqual(engine);
    // A file is checked strictly: an address Nib wouldn't store is refused with where.
    const bad = refused(
      parseSettingsFile(
        file({ ...mine(), engine: { check: 'languagetool', languageToolUrl: 'ftp://x' } }),
      ),
    );
    expect(bad.reason).toBe('invalid');
  });

  it('refuses what is not a Nib settings file', () => {
    expect(refused(parseSettingsFile('not json')).reason).toBe('not-json');
    expect(refused(parseSettingsFile('[]')).reason).toBe('not-nib');
    expect(refused(parseSettingsFile('{"format":"other"}')).reason).toBe('not-nib');
    expect(refused(parseSettingsFile('x'.repeat(MAX_FILE_BYTES + 1))).reason).toBe('too-large');
  });

  it('refuses a file or settings from a newer Nib', () => {
    expect(refused(parseSettingsFile(file(mine(), { version: 2 }))).reason).toBe('newer');
    expect(refused(parseSettingsFile(file({ ...mine(), schemaVersion: 4 }))).reason).toBe('newer');
    expect(describeRefusal({ ok: false, reason: 'newer' })).toContain('newer version of Nib');
  });

  it('refuses invalid files whole, and says where; nothing falls back to a default', () => {
    const cases: [unknown, Record<string, unknown>, string][] = [
      [
        { ...mine(), budget: { ...mine().budget, dailyUsd: 5_000 } },
        {},
        'settings.budget.dailyUsd',
      ],
      [
        { ...mine(), sites: { 'not a site': { live: true, formality: 'neutral' } } },
        {},
        'settings.sites',
      ],
      [{ ...mine(), dialect: 'en-XX' }, {}, 'settings.dialect'],
      [{ ...mine(), surprise: true }, {}, 'settings'],
      [{ ...mine(), dictionary: ['ok', 'x'.repeat(80)] }, {}, 'settings.dictionary.1'],
      [
        { ...mine(), dictionary: Array.from({ length: 5_001 }, (_, i) => `w${i}`) },
        {},
        'settings.dictionary',
      ],
      [{ ...mine(), styleProfile: 'x'.repeat(1_501) }, {}, 'settings.styleProfile'],
      [mine(), { apiKey: 'not a key' }, 'apiKey'],
      [mine(), { extra: 1 }, 'file'],
      ['settings', {}, 'settings'],
    ];
    for (const [settings, extra, where] of cases) {
      const result = refused(parseSettingsFile(file(settings, extra)));
      expect(result.reason, where).toBe('invalid');
      const message = describeRefusal(result);
      expect(message, where).toContain(where);
      expect(message).toMatch(/^This settings file has problems, so nothing was changed:/);
      expect(message).not.toContain('not a key');
    }
  });

  it('lists at most five problems', () => {
    const result = refused(
      parseSettingsFile(
        file({
          ...mine(),
          dictionary: Array.from({ length: 8 }, () => 'x'.repeat(80)),
        }),
      ),
    );
    const message = describeRefusal(result);
    expect(message.split('\n').filter((l) => l.startsWith('• settings'))).toHaveLength(5);
    expect(message).toContain('• and 3 more');
  });

  it('migrateStrict: refuses a non-object and keeps a valid one as it is', () => {
    expect(migrateStrict(null)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(migrateStrict(defaultSettings())).toEqual({ ok: true, settings: defaultSettings() });
  });
});
