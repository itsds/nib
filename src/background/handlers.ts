import { isPaused } from '../core/pause';
import type { Engine } from '../engine/engine';
import type { OptionsSection } from '../shared/constants';
import { addWords } from '../shared/dictionary';
import { checkNeedsKey, checkNeedsNetwork } from '../shared/engine-settings';
import { type Logger, sanitizeMeta } from '../shared/log';
import type { KeyState } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import { buildSettingsFile, describeRefusal, parseSettingsFile } from '../shared/settings-file';
import { isOriginEnabled, originOf } from '../shared/sites';
import type { KeyStatusStore } from './key-status';
import type { Budget } from './budget';
import type { Diagnostics } from './diagnostics';
import type { Handlers } from './router';
import type { PendingSites } from './pending-sites';
import type { SecretStore } from './secrets';
import type { SiteRegistry } from './sites';

export interface HandlerDeps {
  secrets: SecretStore;
  keyStatus: KeyStatusStore;
  settings: SettingsStore;
  engine: Engine;
  log: Logger;
  isOnline: () => boolean;
  /** Called after the key or its state changes (updates the toolbar badge). */
  onKeyStateChange?: (state: KeyState) => Promise<void>;
  sites?: SiteRegistry;
  /** Sites the popup is asking access for (FFX-03). */
  pendingSites?: PendingSites;
  budget?: Pick<Budget, 'status' | 'count' | 'usage'>;
  openOptions?: (section?: OptionsSection) => Promise<void>;
  now?: () => number;
  /** Developer builds only: reads the debug overlay switch (task 2.12). */
  debugOverlay?: () => Promise<boolean>;
  /** Saves the diagnostics buffer (task 4.7). */
  diagnostics?: Pick<Diagnostics, 'flush'>;
}

export async function currentKeyState(
  secrets: SecretStore,
  keyStatus: KeyStatusStore,
): Promise<KeyState> {
  return (await secrets.has()) ? keyStatus.get() : 'missing';
}

/** Request handlers. Responses never contain the key (PRV-03). */
export function createHandlers(deps: HandlerDeps): Handlers {
  const { secrets, keyStatus, settings, engine, log, isOnline } = deps;
  const now = deps.now ?? Date.now;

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

    // Content scripts can't read chrome.storage (TRUSTED_CONTEXTS), so they ask here.
    // The answer holds no text and no key: only switches and the key's state.
    'content.config': async (_request, { sender, fromExtensionPage }) => {
      const current = await settings.get();
      // An about:blank or srcdoc frame (TinyMCE, CKEditor 4) has no address of
      // its own: it belongs to the page that made it (FLD-10).
      const origin = originOf(sender.url) ?? originOf(sender.origin);
      const siteEnabled = fromExtensionPage || isOriginEnabled(current, origin);
      const site = origin ? current.sites[origin] : undefined;
      return {
        siteEnabled,
        showBadge: current.ui.showBadge,
        paused: isPaused(current, now()),
        theme: current.ui.theme,
        keyState: await currentKeyState(secrets, keyStatus),
        checkerNoticeShown: current.ui.checkerNoticeShown,
        ...(deps.debugOverlay ? { debugOverlay: await deps.debugOverlay() } : {}),
        // Live checking: only where Nib may read (PRV-01). Nib's own pages count as neutral.
        ...(siteEnabled
          ? {
              live: {
                on: fromExtensionPage || site?.live === true,
                formality: site?.formality ?? 'neutral',
                pausedUntil: current.pausedUntil,
                debounceMs: current.ui.debounceMs,
                hoverDelayMs: current.ui.hoverDelayMs,
                hideSpellcheck: current.ui.hideNativeSpellcheck,
                needsKey: checkNeedsKey(current.engine.check),
                needsNetwork: checkNeedsNetwork(
                  current.engine.check,
                  current.engine.languageToolUrl,
                ),
              },
            }
          : {}),
      };
    },

    'options.open': async (request) => {
      await deps.openOptions?.(request.section);
      return { opened: true };
    },

    'site.intent': async ({ origin }) => {
      await deps.pendingSites?.note(origin);
      return { noted: true };
    },

    'site.toggle': async ({ origin, enabled }) => {
      if (!deps.sites) return { enabled: false };
      if (enabled) return { enabled: await deps.sites.enable(origin) };
      await deps.sites.disable(origin);
      return { enabled: false };
    },

    'pause.set': async ({ until }) => {
      const next = await settings.update((current) => ({
        ...current,
        pausedUntil: until !== null && until > now() ? until : null,
      }));
      return { pausedUntil: next.pausedUntil };
    },

    // A card's "Add to dictionary" (USR-03). Every open page hears about it
    // through `config.changed`. The word is never logged.
    'dictionary.add': async ({ word }) => {
      let result: 'added' | 'exists' | 'full' = 'added';
      await settings.update((current) => {
        const out = addWords(current.dictionary, [word]);
        result = out.added ? 'added' : out.full ? 'full' : 'exists';
        return out.added ? { ...current, dictionary: out.dictionary } : current;
      });
      log.info('diag', { kind: `dictionary.${result}` });
      return { result };
    },

    // A card's "Turn off this type" (USR-02).
    'category.off': async ({ category }) => {
      await settings.update((current) => ({
        ...current,
        categories: { ...current.categories, [category]: false },
      }));
      log.info('diag', { kind: `category.off.${category}` });
      return { off: true };
    },

    'notice.shown': async () => {
      await settings.update((current) => ({
        ...current,
        ui: { ...current.ui, checkerNoticeShown: true },
      }));
      return { recorded: true };
    },

    'budget.status': async () => {
      if (!deps.budget) throw new Error('no budget');
      return deps.budget.status();
    },

    // The usage dashboard (task 4.6): counts and numbers only, never text.
    'usage.accepted': async ({ count }) => {
      if (!deps.budget) throw new Error('no budget');
      await deps.budget.count('accepted', count);
      return { recorded: true as const };
    },

    'usage.get': async () => {
      if (!deps.budget) throw new Error('no budget');
      return deps.budget.usage();
    },

    'diag.event': async ({ event, meta }) => {
      log.info(event, sanitizeMeta(meta));
      return Promise.resolve({ recorded: true });
    },

    // Export (task 4.8): the key leaves the background only when you ticked it.
    'settings.export': async ({ includeKey }) => {
      const key = includeKey ? await secrets.get() : null;
      const text = buildSettingsFile(await settings.get(), now(), key ?? undefined);
      log.info('diag', { kind: 'settings.export', ok: true });
      return { text, withKey: key !== null };
    },

    // Import (task 4.8, EXT-06): all or nothing. The options page asked Chrome
    // for the sites' access first; sites without it are left out.
    'settings.import': async ({ text }) => {
      const file = parseSettingsFile(text);
      if (!file.ok) {
        log.warn('diag', { kind: `settings.import.${file.reason}`, ok: false });
        return { result: 'refused' as const, message: describeRefusal(file) };
      }
      const before = await settings.get();
      const incoming = Object.keys(file.settings.sites);
      if (deps.sites) {
        for (const origin of Object.keys(before.sites)) {
          if (!incoming.includes(origin)) await deps.sites.disable(origin);
        }
      }
      await settings.update((current) => ({
        ...file.settings,
        // A pause belongs to this browser; an imported profile is set up.
        pausedUntil: current.pausedUntil,
        onboarded: true,
      }));
      let enabled = incoming;
      if (deps.sites) {
        // Sites without Chrome's access leave the settings here (EXT-04).
        await deps.sites.sync();
        const after = await settings.get();
        enabled = incoming.filter((origin) => Object.hasOwn(after.sites, origin));
        await deps.sites.injectIntoOpenTabs(enabled);
      }
      if (file.apiKey) {
        await secrets.set(file.apiKey);
        await keyStatus.set('unknown');
        log.info('key.saved');
        await changed();
      }
      log.info('diag', { kind: 'settings.import', ok: true, count: enabled.length });
      return {
        result: 'imported' as const,
        sites: enabled.length,
        needAccess: incoming.filter((origin) => !enabled.includes(origin)),
        key: file.apiKey !== undefined,
      };
    },

    // The diagnostics page (task 4.7): metadata only, by construction (shared/log.ts).
    'diag.list': async () => Promise.resolve({ entries: log.entries().map((e) => ({ ...e })) }),

    'diag.clear': async () => {
      log.clear();
      await deps.diagnostics?.flush();
      return { cleared: true as const };
    },
  };
}
