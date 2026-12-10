import type { KeyValueArea } from '../shared/storage';

/**
 * A key-value area in the extension's own IndexedDB (docs/PLAN.md task 6a.3,
 * FFX-01). Firefox has no `storage.local.setAccessLevel`, so a content script
 * there can read everything in `storage.local`. The extension's IndexedDB
 * belongs to its moz-extension origin: a content script runs with the page's
 * origin and can't open it. Only the background uses this.
 */

const STORE = 'kv';

export function indexedDbArea(name: string, factory: IDBFactory = indexedDB): KeyValueArea {
  let opened: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opened = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        opened = null;
        reject(request.error ?? new Error('IndexedDB open failed'));
      };
    }));

  async function write(apply: (store: IDBObjectStore) => void): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      apply(tx.objectStore(STORE));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
  }

  return {
    async get(key) {
      const db = await open();
      const value = await new Promise<unknown>((resolve, reject) => {
        const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'));
      });
      return value === undefined ? {} : { [key]: value };
    },
    set: (items) =>
      write((store) => {
        for (const [key, value] of Object.entries(items)) store.put(value, key);
      }),
    remove: (key) => write((store) => store.delete(key)),
  };
}

/**
 * `primary`, or `fallback` once `primary` fails (FFX-01): a Firefox that
 * keeps no IndexedDB for extensions still gets a key that works until it
 * closes, in `storage.session`, which content scripts can't read either.
 */
export function withFallback(
  primary: KeyValueArea,
  fallback: KeyValueArea,
  onFallback: () => void = () => {},
): KeyValueArea {
  let failed = false;
  async function attempt<T>(run: (area: KeyValueArea) => Promise<T>): Promise<T> {
    if (!failed) {
      try {
        return await run(primary);
      } catch {
        failed = true;
        onFallback();
      }
    }
    return run(fallback);
  }
  return {
    get: (key) => attempt((area) => area.get(key)),
    set: (items) => attempt((area) => area.set(items)),
    remove: (key) => attempt((area) => area.remove(key)),
  };
}
