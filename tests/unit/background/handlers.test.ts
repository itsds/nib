import { describe, expect, it, vi } from 'vitest';
import { createHandlers, type HandlerDeps } from '../../../src/background/handlers';
import { createKeyStatusStore } from '../../../src/background/key-status';
import type { Handler } from '../../../src/background/router';
import { createSecretStore } from '../../../src/background/secrets';
import type { Engine, TestKeyResult } from '../../../src/engine/engine';
import { createLogger } from '../../../src/shared/log';
import type { KeyState, RequestType } from '../../../src/shared/messages';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const GOOD = 'sk-ant-api03-GOODKEYGOODKEY_123';
const BAD = 'sk-ant-api03-BADKEYBADKEY_456';
const ctx = { sender: { id: 'x' }, fromExtensionPage: true };

function setup(
  options: { online?: boolean; result?: (key: string) => TestKeyResult; savedKey?: string } = {},
) {
  const mem = memoryStorage();
  const secrets = createSecretStore(mem.area);
  const keyStatus = createKeyStatusStore(mem.area);
  const settings = createSettingsStore(mem.area, mem.changes);
  const log = createLogger();
  const states: KeyState[] = [];
  const testKey = vi.fn(({ apiKey }: { apiKey: string }) =>
    Promise.resolve(
      options.result?.(apiKey) ??
        (apiKey === GOOD
          ? ({ ok: true, latencyMs: 42, usage: null } as const)
          : ({ ok: false, code: 'BAD_KEY', field: null } as const)),
    ),
  );
  const engine = { kind: 'mock', testKey, check: vi.fn(), rewrite: vi.fn() } as unknown as Engine;
  const deps: HandlerDeps = {
    secrets,
    keyStatus,
    settings,
    engine,
    log,
    isOnline: () => options.online ?? true,
    onKeyStateChange: (state) => {
      states.push(state);
      return Promise.resolve();
    },
  };
  const handlers = createHandlers(deps);
  function call<T extends RequestType>(type: T, extra: Record<string, unknown> = {}) {
    const handler = handlers[type] as Handler<T>;
    return handler({ type, ...extra } as never, ctx);
  }
  const ready = options.savedKey ? secrets.set(options.savedKey) : Promise.resolve();
  return { call, mem, secrets, keyStatus, settings, log, states, testKey, ready };
}

describe('key handlers', () => {
  it('NET-01: with no key, status is "missing"', async () => {
    const { call } = setup();
    expect(await call('key.status')).toEqual({ state: 'missing' });
  });

  it('NET-01: testing with no key returns NO_KEY and sends nothing', async () => {
    const { call, testKey, states } = setup();
    expect(await call('key.test')).toEqual({
      ok: false,
      code: 'NO_KEY',
      field: null,
      saved: false,
    });
    expect(testKey).not.toHaveBeenCalled();
    expect(states).toEqual([]); // nothing changed: the badge already shows "!" from startup
  });

  it('NET-05: offline, the test makes no request and says OFFLINE', async () => {
    const { call, testKey, secrets } = setup({ online: false });
    expect(await call('key.test', { apiKey: GOOD })).toEqual({
      ok: false,
      code: 'OFFLINE',
      field: null,
      saved: false,
    });
    expect(testKey).not.toHaveBeenCalled();
    expect(await secrets.get()).toBeNull();
  });

  it('a working typed key is saved and marked valid', async () => {
    const { call, secrets, states, testKey } = setup();
    expect(await call('key.test', { apiKey: GOOD })).toEqual({
      ok: true,
      saved: true,
      latencyMs: 42,
    });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'valid' });
    expect(states.at(-1)).toBe('valid');
    expect(testKey).toHaveBeenCalledWith({
      apiKey: GOOD,
      models: { check: 'claude-haiku-5-5', rewrite: 'claude-opus-5-5' },
    });
  });

  it('LLM-09: the test uses the model IDs from settings', async () => {
    const { call, settings, testKey } = setup();
    await settings.update((s) => ({
      ...s,
      models: { check: 'claude-haiku-9', rewrite: 'claude-opus-9' },
    }));
    await call('key.test', { apiKey: GOOD });
    expect(testKey).toHaveBeenCalledWith({
      apiKey: GOOD,
      models: { check: 'claude-haiku-9', rewrite: 'claude-opus-9' },
    });
  });

  it('LLM-09: an unknown model saves the working key and names the model field', async () => {
    const { call, secrets } = setup({
      result: () => ({ ok: false, code: 'BAD_MODEL', field: 'rewrite' }),
    });
    expect(await call('key.test', { apiKey: GOOD })).toEqual({
      ok: false,
      code: 'BAD_MODEL',
      field: 'rewrite',
      saved: true,
    });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'valid' });
  });

  it('NET-02: a rejected typed key is not saved and leaves the saved key alone', async () => {
    const { call, secrets, ready } = setup({ savedKey: GOOD });
    await ready;
    expect(await call('key.test', { apiKey: BAD })).toEqual({
      ok: false,
      code: 'BAD_KEY',
      field: null,
      saved: false,
    });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'unknown' });
  });

  it('NET-02: a rejected saved key is marked invalid (the badge shows "!")', async () => {
    const { call, states, ready } = setup({ savedKey: BAD });
    await ready;
    expect(await call('key.test')).toMatchObject({ ok: false, code: 'BAD_KEY', saved: false });
    expect(await call('key.status')).toEqual({ state: 'invalid' });
    expect(states.at(-1)).toBe('invalid');
  });

  it('NET-08: a billing problem is reported and the key is not saved', async () => {
    const { call, secrets } = setup({
      result: () => ({ ok: false, code: 'BILLING', field: null }),
    });
    expect(await call('key.test', { apiKey: GOOD })).toMatchObject({
      ok: false,
      code: 'BILLING',
      saved: false,
    });
    expect(await secrets.get()).toBeNull();
  });

  it('testing the saved key does not save it again', async () => {
    const { call, ready, mem } = setup({ savedKey: GOOD });
    await ready;
    const set = vi.spyOn(mem.area, 'set');
    expect(await call('key.test')).toEqual({ ok: true, saved: false, latencyMs: 42 });
    expect(set.mock.calls.flatMap((c) => Object.keys(c[0]))).toEqual(['nib.keyStatus']);
  });

  it('key.set saves without testing; key.clear removes the key', async () => {
    const { call, secrets, states } = setup();
    expect(await call('key.set', { apiKey: GOOD })).toEqual({ saved: true });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'unknown' });
    expect(await call('key.clear')).toEqual({ cleared: true });
    expect(await secrets.get()).toBeNull();
    expect(await call('key.status')).toEqual({ state: 'missing' });
    expect(states).toEqual(['unknown', 'missing']);
  });

  it('PRV-03: no response, log entry or settings value ever contains the key', async () => {
    const { call, log, settings, ready } = setup({ savedKey: GOOD });
    await ready;
    const responses = [
      await call('key.status'),
      await call('key.test'),
      await call('key.test', { apiKey: GOOD }),
      await call('key.test', { apiKey: BAD }),
      await call('key.set', { apiKey: GOOD }),
      await call('diag.event', { event: 'diag', meta: { kind: GOOD, model: GOOD, text: GOOD } }),
      await call('key.clear'),
    ];
    const everything = JSON.stringify({
      responses,
      log: log.entries(),
      settings: await settings.get(),
    });
    expect(everything).not.toContain('GOODKEY');
    expect(everything).not.toContain('BADKEY');
  });

  it('diag.event records sanitized metadata only', async () => {
    const { call, log } = setup();
    expect(await call('diag.event', { event: 'command', meta: { ms: 5, text: 'hello' } })).toEqual({
      recorded: true,
    });
    expect(log.entries().at(-1)).toMatchObject({ event: 'command', meta: { ms: 5 } });
    expect(JSON.stringify(log.entries())).not.toContain('hello');
  });

  it('works without a key-state listener', async () => {
    const mem = memoryStorage();
    const handlers = createHandlers({
      secrets: createSecretStore(mem.area),
      keyStatus: createKeyStatusStore(mem.area),
      settings: createSettingsStore(mem.area, mem.changes),
      engine: {} as Engine,
      log: createLogger(),
      isOnline: () => true,
    });
    await expect(handlers['key.clear']?.({ type: 'key.clear' }, ctx)).resolves.toEqual({
      cleared: true,
    });
  });
});
