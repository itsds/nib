import type { Engine } from '../engine/engine';
import { type Logger, sanitizeMeta } from '../shared/log';
import type { KeyState } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import type { KeyStatusStore } from './key-status';
import type { Handlers } from './router';
import type { SecretStore } from './secrets';

export interface HandlerDeps {
  secrets: SecretStore;
  keyStatus: KeyStatusStore;
  settings: SettingsStore;
  engine: Engine;
  log: Logger;
  isOnline: () => boolean;
  /** Called after the key or its state changes (updates the toolbar badge). */
  onKeyStateChange?: (state: KeyState) => Promise<void>;
}

export async function currentKeyState(
  secrets: SecretStore,
  keyStatus: KeyStatusStore,
): Promise<KeyState> {
  return (await secrets.has()) ? keyStatus.get() : 'missing';
}

/** Phase 0 request handlers. Responses never contain the key (PRV-03). */
export function createHandlers(deps: HandlerDeps): Handlers {
  const { secrets, keyStatus, settings, engine, log, isOnline } = deps;

  async function changed(): Promise<void> {
    await deps.onKeyStateChange?.(await currentKeyState(secrets, keyStatus));
  }

  return {
    'key.status': async () => ({ state: await currentKeyState(secrets, keyStatus) }),

    'key.set': async ({ apiKey }) => {
      await secrets.set(apiKey);
      await keyStatus.set('unknown');
      log.info('key.saved');
      await changed();
      return { saved: true };
    },

    'key.clear': async () => {
      await secrets.clear();
      await keyStatus.set('unknown');
      log.info('key.cleared');
      await changed();
      return { cleared: true };
    },

    'key.test': async ({ apiKey }) => {
      const typed = apiKey !== undefined;
      const candidate = apiKey ?? (await secrets.get());
      // NET-01: no key yet. Say so instead of failing silently; send nothing.
      if (!candidate) return { ok: false, code: 'NO_KEY', field: null, saved: false };
      // NET-05: offline. Make no request.
      if (!isOnline()) return { ok: false, code: 'OFFLINE', field: null, saved: false };

      const { models } = await settings.get();
      const result = await engine.testKey({ apiKey: candidate, models });
      // The key authenticated if the call worked, or failed only on a model ID.
      const keyWorks = result.ok || result.code === 'BAD_MODEL';
      let saved = false;
      if (keyWorks) {
        if (typed) {
          await secrets.set(candidate);
          saved = true;
        }
        await keyStatus.set('valid');
      } else if (!typed && result.code === 'BAD_KEY') {
        // NET-02: the saved key was rejected. Later phases stop live checks on this state.
        await keyStatus.set('invalid');
      }
      log.info(
        'key.tested',
        result.ok ? { ok: true, ms: result.latencyMs } : { ok: false, code: result.code },
      );
      await changed();
      return result.ok
        ? { ok: true, saved, latencyMs: result.latencyMs }
        : { ok: false, code: result.code, field: result.field, saved };
    },

    'diag.event': async ({ event, meta }) => {
      log.info(event, sanitizeMeta(meta));
      return Promise.resolve({ recorded: true });
    },
  };
}
