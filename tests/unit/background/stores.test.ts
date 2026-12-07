import { describe, expect, it, vi } from 'vitest';
import { showKeyState, type BadgeApi } from '../../../src/background/badge';
import { createKeyStatusStore } from '../../../src/background/key-status';
import { createSecretStore } from '../../../src/background/secrets';
import { memoryStorage } from '../../helpers/memory-storage';

describe('secret store', () => {
  it('saves, trims, reads and clears the key', async () => {
    const mem = memoryStorage();
    const secrets = createSecretStore(mem.area);
    expect(await secrets.get()).toBeNull();
    expect(await secrets.has()).toBe(false);
    await secrets.set('  sk-ant-api03-abcdefgh  ');
    expect(await secrets.get()).toBe('sk-ant-api03-abcdefgh');
    expect(await secrets.has()).toBe(true);
    await secrets.clear();
    expect(await secrets.get()).toBeNull();
  });

  it('PRV-03: keeps the key apart from settings, under its own storage key', async () => {
    const mem = memoryStorage();
    await createSecretStore(mem.area).set('sk-ant-api03-abcdefgh');
    expect([...mem.data.keys()]).toEqual(['nib.secret.apiKey']);
  });

  it('ignores a damaged stored value', async () => {
    const mem = memoryStorage({ 'nib.secret.apiKey': 42 });
    expect(await createSecretStore(mem.area).get()).toBeNull();
  });

  it('uses chrome.storage.local by default', async () => {
    await createSecretStore().set('sk-ant-api03-abcdefgh');
    expect(await createSecretStore().has()).toBe(true);
  });
});

describe('key status store', () => {
  it('defaults to unknown and remembers valid or invalid', async () => {
    const mem = memoryStorage({ 'nib.keyStatus': 'weird' });
    const status = createKeyStatusStore(mem.area);
    expect(await status.get()).toBe('unknown');
    await status.set('valid');
    expect(await status.get()).toBe('valid');
    await status.set('invalid');
    expect(await status.get()).toBe('invalid');
    expect(await createKeyStatusStore().get()).toBe('unknown');
  });
});

describe('toolbar badge', () => {
  function fakeAction() {
    const calls: { text?: string; title?: string; color?: string }[] = [];
    const action: BadgeApi = {
      setBadgeText: vi.fn((d: { text: string }) => {
        calls.push({ text: d.text });
        return Promise.resolve();
      }),
      setBadgeBackgroundColor: vi.fn((d: { color: string }) => {
        calls.push({ color: d.color });
        return Promise.resolve();
      }),
      setTitle: vi.fn((d: { title: string }) => {
        calls.push({ title: d.title });
        return Promise.resolve();
      }),
    };
    return { action, calls };
  }

  it('NET-01: shows "!" and asks for a key when none is saved', async () => {
    const { action, calls } = fakeAction();
    await showKeyState(action, 'missing');
    expect(calls).toContainEqual({ text: '!' });
    expect(calls).toContainEqual({ title: 'Nib: add your API key' });
  });

  it('NET-02: shows "!" when the key was rejected', async () => {
    const { action, calls } = fakeAction();
    await showKeyState(action, 'invalid');
    expect(calls).toContainEqual({ text: '!' });
    expect(calls).toContainEqual({ title: 'Nib: your API key was rejected' });
  });

  it('clears the badge for a working or untested key', async () => {
    for (const state of ['valid', 'unknown'] as const) {
      const { action, calls } = fakeAction();
      await showKeyState(action, state);
      expect(calls).toContainEqual({ text: '' });
      expect(calls.some((c) => c.color !== undefined)).toBe(false);
    }
  });
});
