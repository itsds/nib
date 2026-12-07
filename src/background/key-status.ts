import { STORAGE_KEYS } from '../shared/constants';
import type { KeyState } from '../shared/messages';
import { type KeyValueArea, localArea } from '../shared/storage';

/**
 * Whether the saved key last worked. Holds no secret: later phases read it to
 * stop live checks while the key is invalid (NET-02).
 */
type SavedState = Exclude<KeyState, 'missing'>;

export interface KeyStatusStore {
  get(): Promise<SavedState>;
  set(state: SavedState): Promise<void>;
}

export function createKeyStatusStore(area: KeyValueArea = localArea()): KeyStatusStore {
  const key = STORAGE_KEYS.keyStatus;
  return {
    async get() {
      const value = (await area.get(key))[key];
      return value === 'valid' || value === 'invalid' ? value : 'unknown';
    },
    set: (state) => area.set({ [key]: state }),
  };
}
