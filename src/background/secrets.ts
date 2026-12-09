import { BROWSER, type BrowserKind } from '../shared/platform';
import { type KeyValueArea, localArea, sessionArea } from '../shared/storage';
import { indexedDbArea, withFallback } from './idb-area';

/**
 * The API key's only home (docs/PLAN.md section 3.10, rule 1).
 *
 * The key lives in chrome.storage.local under a storage key that is private to
 * this module, and in background memory while a request runs. Nothing here
 * logs it, returns it to a page, or adds it to settings or exports. ESLint
 * forbids importing this module outside src/background.
 *
 * Firefox can't hide storage.local from content scripts, so there the key
 * lives in the extension's own IndexedDB instead (FFX-01): see `secretArea`.
 */
const SECRET_KEY = 'nib.secret.apiKey';

/** The IndexedDB database that holds the key in Firefox (FFX-01). */
const SECRET_DB = 'nib.secret';

export interface SecretStore {
  get(): Promise<string | null>;
  has(): Promise<boolean>;
  set(apiKey: string): Promise<void>;
  clear(): Promise<void>;
}

export function createSecretStore(area: KeyValueArea = localArea()): SecretStore {
  async function get(): Promise<string | null> {
    const value = (await area.get(SECRET_KEY))[SECRET_KEY];
    return typeof value === 'string' && value.length > 0 ? value : null;
  }
  return {
    get,
    has: async () => (await get()) !== null,
    set: (apiKey) => area.set({ [SECRET_KEY]: apiKey.trim() }),
    clear: () => area.remove(SECRET_KEY),
  };
}

/**
 * Move a key that is still in `from` into `to`, then remove it from `from`
 * (FFX-01). A key already in `to` wins. Resolves to whether one was found.
 */
export async function moveSecret(from: KeyValueArea, to: KeyValueArea): Promise<boolean> {
  const value = (await from.get(SECRET_KEY))[SECRET_KEY];
  if (value === undefined) return false;
  const current = (await to.get(SECRET_KEY))[SECRET_KEY];
  if (typeof value === 'string' && value.length > 0 && !(typeof current === 'string' && current))
    await to.set({ [SECRET_KEY]: value });
  await from.remove(SECRET_KEY);
  return true;
}

/** `to`, used only after any key left in `from` has moved into it (FFX-01). */
export function movedFirst(to: KeyValueArea, from: KeyValueArea): KeyValueArea {
  let moved: Promise<void> | null = null;
  const ready = (): Promise<void> =>
    (moved ??= moveSecret(from, to).then(
      () => undefined,
      () => {
        moved = null;
      },
    ));
  return {
    get: async (key) => {
      await ready();
      return to.get(key);
    },
    set: async (items) => {
      await ready();
      return to.set(items);
    },
    remove: async (key) => {
      await ready();
      return to.remove(key);
    },
  };
}

/**
 * Where this build keeps the key: Chrome, in storage.local, which the
 * background hides from content scripts. Firefox, in the extension's
 * IndexedDB, after moving any key out of storage.local; if Firefox keeps no
 * IndexedDB for Nib, in storage.session until it closes (FFX-01).
 */
export function secretArea(
  kind: BrowserKind = BROWSER,
  onFallback: () => void = () => {},
): KeyValueArea {
  if (kind !== 'firefox') return localArea();
  return movedFirst(withFallback(indexedDbArea(SECRET_DB), sessionArea(), onFallback), localArea());
}
