import { useEffect, useMemo, useState } from 'preact/hooks';
import { type Settings, type SettingsStore, createSettingsStore } from '../../shared/settings';

/**
 * The options page's view of the settings. Nib's own pages are trusted
 * contexts: they read and write `chrome.storage.local` directly, and every
 * other context hears of a change through `storage.onChanged` (USR-06).
 * Changes that touch Chrome itself (site permissions, the API key) go
 * through the background instead.
 */
export interface SettingsHandle {
  settings: Settings | null;
  store: SettingsStore;
  /** Apply a change. Resolves false (nothing saved) when the result is invalid. */
  update(change: (current: Settings) => Settings): Promise<boolean>;
}

export function useSettings(): SettingsHandle {
  const store = useMemo(() => createSettingsStore(), []);
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    let live = true;
    void store.get().then((value) => {
      if (live) setSettings(value);
    });
    const stop = store.subscribe((next) => setSettings(next));
    return () => {
      live = false;
      stop();
    };
  }, [store]);

  async function update(change: (current: Settings) => Settings): Promise<boolean> {
    try {
      setSettings(await store.update(change));
      return true;
    } catch {
      return false;
    }
  }

  return { settings, store, update };
}
