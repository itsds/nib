import { describe, expect, it, vi } from 'vitest';
import {
  chooseEngine,
  requestServerAccess,
  testServer,
} from '../../../src/entrypoints/options/engine-actions';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

function setup(granted: boolean | Error = true) {
  const mem = memoryStorage();
  const settings = createSettingsStore(mem.area, mem.changes);
  const permissions = {
    request: vi.fn((_: { origins: string[] }) =>
      granted instanceof Error ? Promise.reject(granted) : Promise.resolve(granted),
    ),
  };
  const update = async (change: Parameters<typeof settings.update>[0]) => {
    try {
      await settings.update(change);
      return true;
    } catch {
      return false;
    }
  };
  return { settings, permissions, update };
}

describe('choosing the engine in Options (LTE-08)', () => {
  it('LTE-08: turning LanguageTool on asks Chrome for the server first, then saves', async () => {
    const { settings, permissions, update } = setup();
    const outcome = await chooseEngine(
      { check: 'languagetool', languageToolUrl: 'http://localhost:8081' },
      update,
      permissions,
    );
    expect(outcome).toBe('saved');
    expect(permissions.request).toHaveBeenCalledWith({ origins: ['http://localhost/*'] });
    expect((await settings.get()).engine.check).toBe('languagetool');
  });

  it('LTE-08: if you say no, the engine stays as it was', async () => {
    for (const answer of [false, new Error('not a gesture')]) {
      const { settings, permissions, update } = setup(answer);
      const outcome = await chooseEngine(
        { check: 'hybrid', languageToolUrl: 'https://lt.example.org' },
        update,
        permissions,
      );
      expect(outcome).toBe('refused');
      expect((await settings.get()).engine).toEqual({
        check: 'claude',
        languageToolUrl: 'http://localhost:8081',
      });
    }
  });

  it('switching back to Claude asks for nothing', async () => {
    const { settings, permissions, update } = setup();
    await settings.update((s) => ({
      ...s,
      engine: { check: 'languagetool', languageToolUrl: 'http://localhost:8081' },
    }));
    const outcome = await chooseEngine(
      { check: 'claude', languageToolUrl: 'http://localhost:8081' },
      update,
      permissions,
    );
    expect(outcome).toBe('saved');
    expect(permissions.request).not.toHaveBeenCalled();
    expect((await settings.get()).engine.check).toBe('claude');
  });

  it('LTE-09: an address the settings refuse is reported, and nothing changes', async () => {
    const { settings, permissions, update } = setup();
    const outcome = await chooseEngine(
      { check: 'claude', languageToolUrl: 'http://192.168.1.5:8081' },
      update,
      permissions,
    );
    expect(outcome).toBe('invalid');
    expect((await settings.get()).engine.languageToolUrl).toBe('http://localhost:8081');
  });

  it('requestServerAccess asks for the host, every port', async () => {
    const { permissions } = setup();
    expect(await requestServerAccess('https://lt.example.org:8443/api', permissions)).toBe(true);
    expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://lt.example.org/*'] });
  });
});

describe('Test connection in Options (LTE-08)', () => {
  function deps(options: {
    granted?: boolean;
    engine?: 'claude' | 'languagetool';
    reply?: unknown;
  }) {
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    const permissions = {
      request: vi.fn((_: { origins: string[] }) => Promise.resolve(options.granted ?? true)),
      remove: vi.fn((_: { origins: string[] }) => Promise.resolve(true)),
    };
    const send = vi.fn((_: unknown) =>
      options.reply instanceof Error
        ? Promise.reject(options.reply)
        : Promise.resolve(
            options.reply ?? { ok: true, data: { ok: true, latencyMs: 9, version: '6.8' } },
          ),
    );
    const ready = settings.update((s) => ({
      ...s,
      engine: { check: options.engine ?? 'claude', languageToolUrl: 'http://localhost:8081' },
    }));
    return { settings, permissions, send, ready, current: () => settings.get() };
  }

  it("asks for access, tests through the background, and gives back access Claude doesn't need", async () => {
    const d = deps({ engine: 'claude' });
    await d.ready;
    const result = await testServer('http://localhost:8081', d);
    expect(result).toEqual({ ok: true, latencyMs: 9, version: '6.8' });
    expect(d.send).toHaveBeenCalledWith({ type: 'server.test', url: 'http://localhost:8081' });
    expect(d.permissions.remove).toHaveBeenCalledWith({ origins: ['http://localhost/*'] });
  });

  it('keeps the access while LanguageTool uses that server', async () => {
    const d = deps({ engine: 'languagetool' });
    await d.ready;
    await testServer('http://localhost:8081', d);
    expect(d.permissions.remove).not.toHaveBeenCalled();
  });

  it('LTE-07: refused access answers LT_NO_ACCESS and sends nothing', async () => {
    const d = deps({ granted: false });
    await d.ready;
    expect(await testServer('http://localhost:8081', d)).toEqual({
      ok: false,
      code: 'LT_NO_ACCESS',
    });
    expect(d.send).not.toHaveBeenCalled();
  });

  it('an error from the background becomes its code; a broken channel UNKNOWN', async () => {
    const coded = deps({ reply: { ok: false, code: 'LT_TIMEOUT' } });
    await coded.ready;
    expect(await testServer('http://localhost:8081', coded)).toEqual({
      ok: false,
      code: 'LT_TIMEOUT',
    });
    const broken = deps({ reply: new Error('gone') });
    await broken.ready;
    expect(await testServer('http://localhost:8081', broken)).toEqual({
      ok: false,
      code: 'UNKNOWN',
    });
  });
});
