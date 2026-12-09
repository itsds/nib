import { describe, expect, it, vi } from 'vitest';
import {
  accessNeeded,
  releaseServerAccess,
  serverAccess,
} from '../../../src/background/server-access';
import { createLogger } from '../../../src/shared/log';
import { type Settings, defaultSettings } from '../../../src/shared/settings';

function settingsWith(engine: Settings['engine'], sites: Settings['sites'] = {}): Settings {
  return { ...defaultSettings(), engine, sites };
}

const CLAUDE = { check: 'claude', languageToolUrl: 'http://localhost:8081' } as const;
const LT = { check: 'languagetool', languageToolUrl: 'http://localhost:8081' } as const;
const HYBRID = { check: 'hybrid', languageToolUrl: 'https://lt.example.org' } as const;

function fakePermissions(result: boolean | Error = true) {
  return {
    remove: vi.fn((_: { origins: string[] }) =>
      result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
    ),
  };
}

describe('LanguageTool server access (LTE-08)', () => {
  it('only LanguageTool and hybrid need the server, by host and without a port', () => {
    expect(serverAccess(settingsWith(CLAUDE))).toBeNull();
    expect(serverAccess(settingsWith(LT))).toBe('http://localhost/*');
    expect(serverAccess(settingsWith(HYBRID))).toBe('https://lt.example.org/*');
  });

  it('access is needed by the engine or by an enabled site on the same host', () => {
    expect(accessNeeded(settingsWith(LT), 'http://localhost/*')).toBe(true);
    expect(accessNeeded(settingsWith(CLAUDE), 'http://localhost/*')).toBe(false);
    const site = { 'http://localhost:3000': { live: true, formality: 'neutral' as const } };
    expect(accessNeeded(settingsWith(CLAUDE, site), 'http://localhost/*')).toBe(true);
    expect(accessNeeded(settingsWith(CLAUDE, site), 'https://localhost/*')).toBe(false);
  });

  it('LTE-08: turning the engine off gives the access back', async () => {
    const permissions = fakePermissions();
    const released = await releaseServerAccess(
      settingsWith(LT),
      settingsWith(CLAUDE),
      permissions,
      createLogger(),
    );
    expect(released).toBe('http://localhost/*');
    expect(permissions.remove).toHaveBeenCalledWith({ origins: ['http://localhost/*'] });
  });

  it('LTE-08: changing the address to another host gives the old one back', async () => {
    const permissions = fakePermissions();
    const released = await releaseServerAccess(
      settingsWith(LT),
      settingsWith({ check: 'languagetool', languageToolUrl: 'https://lt.example.org' }),
      permissions,
      createLogger(),
    );
    expect(released).toBe('http://localhost/*');
  });

  it('LTE-08: keeps the access when an enabled site on that host needs it, or only the port changed', async () => {
    const permissions = fakePermissions();
    const log = createLogger();
    const site = { 'http://localhost:3000': { live: true, formality: 'neutral' as const } };
    expect(
      await releaseServerAccess(settingsWith(LT), settingsWith(CLAUDE, site), permissions, log),
    ).toBeNull();
    expect(
      await releaseServerAccess(
        settingsWith(LT),
        settingsWith({ check: 'hybrid', languageToolUrl: 'http://localhost:8010' }),
        permissions,
        log,
      ),
    ).toBeNull();
    expect(permissions.remove).not.toHaveBeenCalled();
  });

  it('nothing to give back when the engine was Claude, or on the first read', async () => {
    const permissions = fakePermissions();
    const log = createLogger();
    expect(
      await releaseServerAccess(settingsWith(CLAUDE), settingsWith(CLAUDE), permissions, log),
    ).toBeNull();
    expect(await releaseServerAccess(null, settingsWith(CLAUDE), permissions, log)).toBeNull();
    expect(permissions.remove).not.toHaveBeenCalled();
  });

  it('a removal Chrome refuses is logged without the address, and reported as nothing given back', async () => {
    const log = createLogger();
    const info = vi.spyOn(log, 'info');
    for (const result of [false, new Error('no')]) {
      expect(
        await releaseServerAccess(
          settingsWith(LT),
          settingsWith(CLAUDE),
          fakePermissions(result),
          log,
        ),
      ).toBeNull();
    }
    expect(info).toHaveBeenCalledWith('diag', { kind: 'languagetool.access.released', ok: false });
    expect(JSON.stringify(info.mock.calls)).not.toContain('localhost');
  });
});
