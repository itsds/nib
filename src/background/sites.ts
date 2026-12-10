import type { Logger } from '../shared/log';
import type { Push } from '../shared/messages';
import type { SettingsStore } from '../shared/settings';
import { defaultFormality, isOriginEnabled, originPattern } from '../shared/sites';
import { accessNeeded } from '../shared/server-access';

/**
 * The site registry (docs/PLAN.md task 1.1 and section 3.9).
 *
 * A site is enabled when it is in `settings.sites` and Chrome granted Nib its
 * host permission. Nib's content script is registered at runtime only for
 * enabled sites, so on every other site Nib reads nothing until you act
 * (PRV-01). The registry keeps three things in step: settings, granted
 * permissions and registered scripts.
 */

/** Built by WXT from src/entrypoints/content/index.ts. */
export const CONTENT_SCRIPT_FILE = 'content-scripts/content.js';
const SCRIPT_ID_PREFIX = 'nib-site:';

export function scriptIdFor(origin: string): string {
  return `${SCRIPT_ID_PREFIX}${origin}`;
}

export interface RegisteredScript {
  id: string;
  matches?: string[] | undefined;
}

/** The parts of chrome.scripting the registry uses. */
export interface ScriptingApi {
  registerContentScripts(
    scripts: {
      id: string;
      matches: string[];
      js: string[];
      allFrames: boolean;
      matchOriginAsFallback: boolean;
      runAt: 'document_idle';
      persistAcrossSessions: boolean;
    }[],
  ): Promise<void>;
  unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
  getRegisteredContentScripts(): Promise<RegisteredScript[]>;
  executeScript(injection: {
    target: { tabId: number; allFrames?: boolean; frameIds?: number[] };
    files: string[];
  }): Promise<unknown>;
}

export interface PermissionsApi {
  contains(permissions: { origins: string[] }): Promise<boolean>;
  remove(permissions: { origins: string[] }): Promise<boolean>;
}

export interface TabsApi {
  query(query: { url?: string[] }): Promise<{ id?: number | undefined }[]>;
  sendMessage(tabId: number, message: Push): Promise<unknown>;
}

export interface SiteRegistryDeps {
  scripting: ScriptingApi;
  permissions: PermissionsApi;
  tabs: TabsApi;
  settings: SettingsStore;
  log: Logger;
}

export interface SiteRegistry {
  /** Make registrations match settings and granted permissions. Runs on install, update and browser start (EXT-03). */
  sync(): Promise<{ registered: string[]; removed: string[] }>;
  /** Enable a site whose permission the popup already obtained. Returns false if Chrome didn't grant it. */
  enable(origin: string): Promise<boolean>;
  /** Turn a site off: settings, registration, open tabs (USR-04) and the permission. */
  disable(origin: string): Promise<void>;
  /** Chrome removed host permissions (chrome://extensions, EXT-04). */
  onPermissionsRemoved(): Promise<string[]>;
  /** Inject the content script into open tabs of enabled sites (after install or update, EXT-02). */
  injectIntoOpenTabs(origins?: string[]): Promise<number>;
  /** Tell every open tab something (best effort). */
  broadcast(message: Push): Promise<void>;
}

export function createSiteRegistry(deps: SiteRegistryDeps): SiteRegistry {
  const { scripting, permissions, tabs, settings, log } = deps;

  async function granted(origin: string): Promise<boolean> {
    try {
      return await permissions.contains({ origins: [originPattern(origin)] });
    } catch {
      return false;
    }
  }

  async function ourScripts(): Promise<RegisteredScript[]> {
    const all = await scripting.getRegisteredContentScripts();
    return all.filter((script) => script.id.startsWith(SCRIPT_ID_PREFIX));
  }

  async function register(origins: string[]): Promise<void> {
    if (origins.length === 0) return;
    await scripting.registerContentScripts(
      origins.map((origin) => ({
        id: scriptIdFor(origin),
        matches: [originPattern(origin)],
        js: [CONTENT_SCRIPT_FILE],
        allFrames: true,
        matchOriginAsFallback: true,
        runAt: 'document_idle',
        // Registrations survive a browser restart (EXT-03).
        persistAcrossSessions: true,
      })),
    );
  }

  async function unregister(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await scripting.unregisterContentScripts({ ids });
  }

  async function tabIdsFor(origins: string[]): Promise<number[]> {
    if (origins.length === 0) return [];
    try {
      const found = await tabs.query({ url: origins.map(originPattern) });
      return found.map((tab) => tab.id).filter((id): id is number => typeof id === 'number');
    } catch {
      return [];
    }
  }

  async function broadcast(message: Push): Promise<void> {
    // Every tab: finding a site's tabs by URL needs the host permission, which
    // may already be gone (EXT-04). Content scripts ignore other origins' pushes.
    const all = await tabs.query({}).catch(() => []);
    for (const tab of all) {
      if (typeof tab.id !== 'number') continue;
      // A tab without Nib's content script has no receiver; that's fine.
      await tabs.sendMessage(tab.id, message).catch(() => undefined);
    }
  }

  async function removeFromSettings(origins: string[]): Promise<void> {
    if (origins.length === 0) return;
    await settings.update((current) => {
      const sites = { ...current.sites };
      for (const origin of origins) delete sites[origin];
      return { ...current, sites };
    });
  }

  async function injectIntoOpenTabs(origins?: string[]): Promise<number> {
    const targets = origins ?? Object.keys((await settings.get()).sites);
    let injected = 0;
    for (const tabId of await tabIdsFor(targets)) {
      try {
        await scripting.executeScript({
          target: { tabId, allFrames: true },
          files: [CONTENT_SCRIPT_FILE],
        });
        injected += 1;
      } catch {
        // The tab navigated away or is still loading; its next load runs the registered script.
      }
    }
    return injected;
  }

  async function sync(): Promise<{ registered: string[]; removed: string[] }> {
    const current = await settings.get();
    const enabled: string[] = [];
    const revoked: string[] = [];
    for (const origin of Object.keys(current.sites)) {
      if (await granted(origin)) enabled.push(origin);
      else revoked.push(origin);
    }
    // A site whose permission is gone is shown as disabled (EXT-04).
    await removeFromSettings(revoked);

    const wanted = new Map(enabled.map((origin) => [scriptIdFor(origin), origin]));
    const existing = await ourScripts();
    const stale = existing
      .filter((script) => {
        const origin = wanted.get(script.id);
        return !origin || script.matches?.[0] !== originPattern(origin);
      })
      .map((script) => script.id);
    await unregister(stale);
    const kept = new Set(existing.map((s) => s.id).filter((id) => !stale.includes(id)));
    const missing = enabled.filter((origin) => !kept.has(scriptIdFor(origin)));
    await register(missing);

    if (stale.length || missing.length || revoked.length) {
      log.info('diag', { kind: 'sites.sync', count: enabled.length });
    }
    return { registered: missing, removed: stale.map((id) => id.slice(SCRIPT_ID_PREFIX.length)) };
  }

  // One enable at a time: in Firefox the popup and the background may both
  // turn the same site on (FFX-03), and a script ID registers only once.
  let enabling: Promise<unknown> = Promise.resolve();
  function enable(origin: string): Promise<boolean> {
    const run = enabling.then(() => enableNow(origin));
    enabling = run.catch(() => undefined);
    return run;
  }

  async function enableNow(origin: string): Promise<boolean> {
    if (!(await granted(origin))) return false;
    const before = await settings.get();
    if (!isOriginEnabled(before, origin)) {
      await settings.update((current) => ({
        ...current,
        sites: {
          ...current.sites,
          [origin]: { live: true, formality: defaultFormality(origin) },
        },
      }));
    }
    const id = scriptIdFor(origin);
    if (!(await ourScripts()).some((script) => script.id === id)) await register([origin]);
    // Open tabs get Nib now, without a reload.
    await injectIntoOpenTabs([origin]);
    log.info('diag', { kind: 'site.enabled', origin });
    return true;
  }

  async function disable(origin: string): Promise<void> {
    await removeFromSettings([origin]);
    const id = scriptIdFor(origin);
    if ((await ourScripts()).some((script) => script.id === id)) await unregister([id]);
    // Remove Nib's UI from open tabs at once (USR-04).
    await broadcast({ type: 'site.disabled', origin });
    // Minimal permissions: give the host permission back, unless your
    // LanguageTool server or another enabled site on that host still needs it
    // (Chrome patterns have no port, LTE-08).
    const pattern = originPattern(origin);
    if (!accessNeeded(await settings.get(), pattern)) {
      await permissions.remove({ origins: [pattern] }).catch(() => false);
    }
    log.info('diag', { kind: 'site.disabled', origin });
  }

  async function onPermissionsRemoved(): Promise<string[]> {
    const current = await settings.get();
    const lost: string[] = [];
    for (const origin of Object.keys(current.sites)) {
      if (!(await granted(origin))) lost.push(origin);
    }
    if (lost.length === 0) return lost;
    await removeFromSettings(lost);
    const ids = new Set(lost.map(scriptIdFor));
    await unregister((await ourScripts()).map((s) => s.id).filter((id) => ids.has(id)));
    for (const origin of lost) {
      await broadcast({ type: 'site.disabled', origin });
      log.info('diag', { kind: 'site.revoked', origin });
    }
    return lost;
  }

  return { sync, enable, disable, onPermissionsRemoved, injectIntoOpenTabs, broadcast };
}
