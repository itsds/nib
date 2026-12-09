import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { indexedDbArea, withFallback } from '../../../src/background/idb-area';
import {
  createSecretStore,
  moveSecret,
  movedFirst,
  secretArea,
} from '../../../src/background/secrets';
import type { KeyValueArea } from '../../../src/shared/storage';
import { memoryStorage } from '../../helpers/memory-storage';

const KEY = 'sk-ant-api03-abcdefgh';

const broken: KeyValueArea = {
  get: () => Promise.reject(new Error('no IndexedDB')),
  set: () => Promise.reject(new Error('no IndexedDB')),
  remove: () => Promise.reject(new Error('no IndexedDB')),
};

describe('the key in Firefox (task 6a.3)', () => {
  it('FFX-01: IndexedDB keeps the key: saves, reads, survives a reopen and clears', async () => {
    const factory = new IDBFactory();
    const secrets = createSecretStore(indexedDbArea('nib.secret', factory));
    expect(await secrets.get()).toBeNull();
    await secrets.set(`  ${KEY}  `);
    expect(await secrets.get()).toBe(KEY);
    // A fresh event page opens the same database (FFX-02).
    expect(await createSecretStore(indexedDbArea('nib.secret', factory)).get()).toBe(KEY);
    await secrets.clear();
    expect(await secrets.has()).toBe(false);
  });

  it('FFX-01: an IndexedDB area reads nothing it was not given and writes several keys at once', async () => {
    const area = indexedDbArea('nib.test', new IDBFactory());
    expect(await area.get('missing')).toEqual({});
    await area.set({ a: 1, b: 'two' });
    expect(await area.get('a')).toEqual({ a: 1 });
    expect(await area.get('b')).toEqual({ b: 'two' });
    await area.remove('a');
    expect(await area.get('a')).toEqual({});
  });

  it('FFX-01: a key left in storage.local moves to IndexedDB and leaves storage.local', async () => {
    const local = memoryStorage({ 'nib.secret.apiKey': KEY, 'nib.settings': { x: 1 } });
    const idb = indexedDbArea('nib.secret', new IDBFactory());
    const secrets = createSecretStore(movedFirst(idb, local.area));
    expect(await secrets.get()).toBe(KEY);
    expect(local.data.has('nib.secret.apiKey')).toBe(false);
    expect(local.data.has('nib.settings')).toBe(true);
    expect(await idb.get('nib.secret.apiKey')).toEqual({ 'nib.secret.apiKey': KEY });
  });

  it('FFX-01: a key already in IndexedDB wins over an old one in storage.local, which is removed', async () => {
    const local = memoryStorage({ 'nib.secret.apiKey': 'sk-ant-api03-old' });
    const target = memoryStorage({ 'nib.secret.apiKey': KEY });
    expect(await moveSecret(local.area, target.area)).toBe(true);
    expect(target.data.get('nib.secret.apiKey')).toBe(KEY);
    expect(local.data.size).toBe(0);
    // A damaged value is removed, not moved.
    const damaged = memoryStorage({ 'nib.secret.apiKey': 42 });
    const empty = memoryStorage();
    expect(await moveSecret(damaged.area, empty.area)).toBe(true);
    expect(empty.data.size).toBe(0);
    expect(damaged.data.size).toBe(0);
    expect(await moveSecret(memoryStorage().area, empty.area)).toBe(false);
  });

  it('FFX-01: saving and clearing also wait for the move, so storage.local never keeps a key', async () => {
    const local = memoryStorage({ 'nib.secret.apiKey': 'sk-ant-api03-old' });
    const target = memoryStorage();
    await createSecretStore(movedFirst(target.area, local.area)).clear();
    expect(local.data.size).toBe(0);
    expect(target.data.size).toBe(0);

    const local2 = memoryStorage({ 'nib.secret.apiKey': 'sk-ant-api03-old' });
    const target2 = memoryStorage();
    await createSecretStore(movedFirst(target2.area, local2.area)).set(KEY);
    expect(local2.data.size).toBe(0);
    expect(target2.data.get('nib.secret.apiKey')).toBe(KEY);
  });

  it('FFX-01: a failed move is tried again on the next use', async () => {
    const local = memoryStorage({ 'nib.secret.apiKey': KEY });
    const target = memoryStorage();
    let fail = true;
    const flaky: KeyValueArea = {
      ...target.area,
      set: (items) => (fail ? Promise.reject(new Error('busy')) : target.area.set(items)),
    };
    const area = movedFirst(flaky, local.area);
    expect(await area.get('nib.secret.apiKey')).toEqual({});
    fail = false;
    expect(await area.get('nib.secret.apiKey')).toEqual({ 'nib.secret.apiKey': KEY });
    expect(local.data.size).toBe(0);
  });

  it('FFX-01: without IndexedDB the key falls back to storage.session, never storage.local', async () => {
    const session = memoryStorage();
    const onFallback = vi.fn();
    const secrets = createSecretStore(withFallback(broken, session.area, onFallback));
    await secrets.set(KEY);
    expect(await secrets.get()).toBe(KEY);
    expect(session.data.get('nib.secret.apiKey')).toBe(KEY);
    expect(onFallback).toHaveBeenCalledOnce();
  });

  it('FFX-01: the Chrome build keeps the key in storage.local, as before', async () => {
    await createSecretStore(secretArea('chrome')).set(KEY);
    expect(await createSecretStore().get()).toBe(KEY);
  });

  it('PRV-03, FFX-01: the Firefox build keeps no key in storage.local', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const local = createSecretStore();
    await local.set('sk-ant-api03-old');
    const secrets = createSecretStore(secretArea('firefox'));
    expect(await secrets.get()).toBe('sk-ant-api03-old');
    await secrets.set(KEY);
    expect(await secrets.get()).toBe(KEY);
    expect(await local.get()).toBeNull();
    vi.unstubAllGlobals();
  });
});
