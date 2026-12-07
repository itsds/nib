import { type KeyValueArea, localArea } from '../shared/storage';

/**
 * The API key's only home (docs/PLAN.md section 3.10, rule 1).
 *
 * The key lives in chrome.storage.local under a storage key that is private to
 * this module, and in background memory while a request runs. Nothing here
 * logs it, returns it to a page, or adds it to settings or exports. ESLint
 * forbids importing this module outside src/background.
 */
const SECRET_KEY = 'nib.secret.apiKey';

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
