import { describe, expect, it } from 'vitest';
import { browserVersion, diagnosticsReport } from '../../../src/shared/diagnostics-report';
import { createLogger } from '../../../src/shared/log';
import { defaultSettings } from '../../../src/shared/settings';

const KEY = 'sk-ant-api03-SECRETSECRETSECRET_abc-123';
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.85 Safari/537.36';

describe('Copy diagnostics (task 4.7)', () => {
  it('PRV-04: switches, counts and lengths; never the words, the style, the sites or the key', () => {
    const settings = {
      ...defaultSettings(),
      onboarded: true,
      dictionary: ['Kubernetes', 'Anthropic'],
      styleProfile: 'Warm and casual with my secret project Bluebird.',
      sites: {
        'https://mail.google.com': { live: true, formality: 'neutral' as const },
        'https://secret-intranet.example.com': { live: false, formality: 'formal' as const },
      },
      categories: { ...defaultSettings().categories, tone: false },
    };
    const log = createLogger({ now: () => Date.UTC(2026, 11, 8, 10, 30) });
    log.info('engine.request', { kind: 'check', model: 'claude-haiku-5-5', ms: 812, count: 2 });
    log.warn('engine.error', { kind: 'check', code: 'TIMEOUT' });
    // Text can't get in through the logger, even through a cast.
    log.info('diag', { kind: 'x', text: 'Dear Sam, I quit.', key: KEY } as never);
    const report = diagnosticsReport({
      version: '0.4.0',
      userAgent: UA,
      keyState: 'valid',
      settings,
      entries: log.entries(),
      now: Date.UTC(2026, 11, 8, 11),
    });
    expect(report).toContain('Nib 0.4.0; Chrome 131.0.6778.85');
    expect(report).toContain('API key: valid');
    expect(report).toContain('sites: 2 (1 checking as you type)');
    expect(report).toContain('dictionary: 2 entries; style profile: 48 characters');
    expect(report).toContain('types off: tone');
    expect(report).toContain('budget: $1/day, $10/month, hard stop on');
    expect(report).toContain(
      '2026-12-08T10:30:00.000Z info engine.request model=claude-haiku-5-5 kind=check ms=812 count=2',
    );
    expect(report).toContain('2026-12-08T10:30:00.000Z warn engine.error code=TIMEOUT kind=check');
    for (const secret of [
      'Kubernetes',
      'Bluebird',
      'secret-intranet',
      'mail.google',
      'Dear Sam',
      'sk-ant',
    ]) {
      expect(report).not.toContain(secret);
    }
  });

  it('LTE-20: the report names the engine and where its server runs, never the address', () => {
    const base = {
      version: '1.1.0',
      userAgent: UA,
      keyState: 'missing' as const,
      entries: [],
      now: 0,
    };
    const claude = diagnosticsReport({ ...base, settings: defaultSettings() });
    expect(claude).toContain('live checks: claude\n');
    expect(claude).not.toContain('localhost');
    const local = diagnosticsReport({
      ...base,
      settings: {
        ...defaultSettings(),
        engine: { check: 'languagetool', languageToolUrl: 'http://localhost:8081' },
      },
    });
    expect(local).toContain('live checks: languagetool; LanguageTool server: this computer');
    const remote = diagnosticsReport({
      ...base,
      settings: {
        ...defaultSettings(),
        engine: { check: 'hybrid', languageToolUrl: 'https://lt.secret-intranet.example' },
      },
    });
    expect(remote).toContain('live checks: hybrid; LanguageTool server: another computer');
    for (const report of [local, remote]) {
      expect(report).not.toMatch(/localhost|8081|secret-intranet/);
    }
  });

  it("reads Chrome's version from the user agent", () => {
    expect(browserVersion(UA)).toBe('Chrome 131.0.6778.85');
    expect(browserVersion('Something else')).toBe('unknown');
  });
});
