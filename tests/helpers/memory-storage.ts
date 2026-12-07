import type {
  KeyValueArea,
  StorageChangeEvent,
  StorageChangeListener,
} from '../../src/shared/storage';

/** An in-memory chrome.storage area with change events, for unit tests. */
export function memoryStorage(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(structuredClone(initial)));
  const listeners = new Set<StorageChangeListener>();

  const area: KeyValueArea = {
    get: (key) => Promise.resolve(data.has(key) ? { [key]: structuredClone(data.get(key)) } : {}),
    set: (items) => {
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: data.get(key), newValue: structuredClone(value) };
        data.set(key, structuredClone(value));
      }
      for (const listener of listeners) listener(changes, 'local');
      return Promise.resolve();
    },
    remove: (key) => {
      const oldValue = data.get(key);
      data.delete(key);
      for (const listener of listeners) listener({ [key]: { oldValue } }, 'local');
      return Promise.resolve();
    },
  };

  const changes: StorageChangeEvent = {
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
  };

  return { area, changes, data, listenerCount: () => listeners.size };
}
