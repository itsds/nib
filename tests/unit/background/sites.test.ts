import { describe, expect, it } from 'vitest';
import {
  CONTENT_SCRIPT_FILE,
  type PermissionsApi,
  type RegisteredScript,
  type ScriptingApi,
  type TabsApi,
  createSiteRegistry,
  scriptIdFor,
} from '../../../src/background/sites';
import { createLogger } from '../../../src/shared/log';
import type { Push } from '../../../src/shared/messages';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const GMAIL = 'https://mail.google.com';
const CLAUDE = 'https://claude.ai';

interface FakeTab {
  id: number;
  url: string;
}

function setup(options: { granted?: string[]; tabs?: FakeTab[]; failInject?: boolean } = {}) {
  const mem = memoryStorage();
  const settings = createSettingsStore(mem.area, mem.changes);
  const granted = new Set(options.granted ?? []);
  const registered = new Map<string, RegisteredScript>();
  const injected: { tabId: number; files: string[] }[] = [];
  const sent: { tabId: number; message: Push }[] = [];
  const openTabs = options.tabs ?? [];

  const scripting: ScriptingApi = {
    registerContentScripts: (scripts) => {
      for (const s of scripts) {
        if (registered.has(s.id)) return Promise.reject(new Error(`Duplicate script ID '${s.id}'`));
        registered.set(s.id, { ...s });
      }
      return Promise.resolve();
    },
    unregisterContentScripts: ({ ids }) => {
      for (const id of ids) registered.delete(id);
      return Promise.resolve();
    },
    getRegisteredContentScripts: () => Promise.resolve([...registered.values()]),
    executeScript: ({ target, files }) => {
      if (options.failInject)
        return Promise.reject(new Error('Cannot access contents of the page'));
      injected.push({ tabId: target.tabId, files });
      return Promise.resolve([]);
    },
  };
  const permissions: PermissionsApi = {
    contains: ({ origins }) => Promise.resolve(origins.every((o) => granted.has(o))),
    remove: ({ origins }) => {
      origins.forEach((o) => granted.delete(o));
      return Promise.resolve(true);
    },
  };
  const tabs: TabsApi = {
    query: ({ url }) =>
      Promise.resolve(
        openTabs.filter(
          (tab) => !url || url.some((pattern) => tab.url.startsWith(pattern.replace('/*', '/'))),
        ),
      ),
    sendMessage: (tabId, message) => {
      sent.push({ tabId, message });
      return Promise.resolve(undefined);
    },
  };
  const registry = createSiteRegistry({
    scripting,
    permissions,
    tabs,
    settings,
    log: createLogger(),
  });
  return { registry, settings, granted, registered, injected, sent };
}

describe('site registry', () => {
  it('PRV-01: registers no content script for a site that is not enabled', async () => {
    const { registry, registered } = setup({ granted: [`${GMAIL}/*`] });
    await registry.sync();
    expect(registered.size).toBe(0);
  });

  it('enabling a granted site saves it with its preset formality and registers the script', async () => {
    const { registry, settings, registered } = setup({ granted: [`${CLAUDE}/*`] });
    expect(await registry.enable(CLAUDE)).toBe(true);
    expect((await settings.get()).sites[CLAUDE]).toEqual({ live: true, formality: 'casual' });
    expect(registered.get(scriptIdFor(CLAUDE))).toMatchObject({
      matches: ['https://claude.ai/*'],
      js: [CONTENT_SCRIPT_FILE],
      allFrames: true,
      matchOriginAsFallback: true,
      persistAcrossSessions: true,
    });
  });

  it('enabling a site Chrome did not grant changes nothing', async () => {
    const { registry, settings, registered } = setup();
    expect(await registry.enable(GMAIL)).toBe(false);
    expect((await settings.get()).sites).toEqual({});
    expect(registered.size).toBe(0);
  });

  it('enabling injects Nib into tabs already open on that site, without a reload', async () => {
    const { registry, injected } = setup({
      granted: [`${GMAIL}/*`],
      tabs: [
        { id: 7, url: 'https://mail.google.com/mail/u/0/' },
        { id: 8, url: 'https://example.com/' },
      ],
    });
    await registry.enable(GMAIL);
    expect(injected).toEqual([{ tabId: 7, files: [CONTENT_SCRIPT_FILE] }]);
  });

  it('enabling twice keeps one registration', async () => {
    const { registry, registered } = setup({ granted: [`${GMAIL}/*`] });
    await registry.enable(GMAIL);
    await registry.enable(GMAIL);
    expect([...registered.keys()]).toEqual([scriptIdFor(GMAIL)]);
  });

  it('a site that already has a formality keeps it when enabled again', async () => {
    const { registry, settings } = setup({ granted: [`${GMAIL}/*`] });
    await settings.update((s) => ({
      ...s,
      sites: { [GMAIL]: { live: false, formality: 'formal' } },
    }));
    await registry.enable(GMAIL);
    expect((await settings.get()).sites[GMAIL]).toEqual({ live: false, formality: 'formal' });
  });

  it('USR-04: disabling removes the site, its script and its permission, and tells open tabs at once', async () => {
    const { registry, settings, registered, granted, sent } = setup({
      granted: [`${GMAIL}/*`],
      tabs: [{ id: 3, url: 'https://mail.google.com/' }],
    });
    await registry.enable(GMAIL);
    await registry.disable(GMAIL);
    expect((await settings.get()).sites).toEqual({});
    expect(registered.size).toBe(0);
    expect(granted.size).toBe(0);
    expect(sent).toContainEqual({ tabId: 3, message: { type: 'site.disabled', origin: GMAIL } });
  });

  it("LTE-08: turning off a site on the LanguageTool server's host keeps the access the server needs", async () => {
    const LOCAL = 'http://localhost:3000';
    const { registry, settings, granted } = setup({ granted: ['http://localhost/*'] });
    await settings.update((s) => ({
      ...s,
      engine: { check: 'languagetool', languageToolUrl: 'http://localhost:8081' },
    }));
    await registry.enable(LOCAL);
    await registry.disable(LOCAL);
    expect((await settings.get()).sites).toEqual({});
    expect(granted.has('http://localhost/*')).toBe(true);
  });

  it('LTE-08: turning off one of two enabled sites on the same host keeps the access the other needs', async () => {
    const { registry, settings, granted } = setup({ granted: ['http://localhost/*'] });
    await registry.enable('http://localhost:3000');
    await registry.enable('http://localhost:4000');
    await registry.disable('http://localhost:3000');
    expect(Object.keys((await settings.get()).sites)).toEqual(['http://localhost:4000']);
    expect(granted.has('http://localhost/*')).toBe(true);
    await registry.disable('http://localhost:4000');
    expect(granted.size).toBe(0);
  });

  it('disabling a site that was never registered is harmless', async () => {
    const { registry } = setup();
    await expect(registry.disable(GMAIL)).resolves.toBeUndefined();
  });

  it('EXT-03: sync re-registers enabled sites whose registration is missing', async () => {
    const { registry, settings, registered } = setup({ granted: [`${GMAIL}/*`, `${CLAUDE}/*`] });
    await settings.update((s) => ({
      ...s,
      sites: {
        [GMAIL]: { live: true, formality: 'neutral' },
        [CLAUDE]: { live: true, formality: 'casual' },
      },
    }));
    expect((await registry.sync()).registered).toEqual([GMAIL, CLAUDE]);
    expect([...registered.keys()].sort()).toEqual([scriptIdFor(CLAUDE), scriptIdFor(GMAIL)]);
    // Running it again changes nothing.
    expect(await registry.sync()).toEqual({ registered: [], removed: [] });
  });

  it('EXT-04: sync disables a site whose permission is gone', async () => {
    const { registry, settings, registered } = setup();
    await settings.update((s) => ({
      ...s,
      sites: { [GMAIL]: { live: true, formality: 'neutral' } },
    }));
    registered.set(scriptIdFor(GMAIL), { id: scriptIdFor(GMAIL), matches: [`${GMAIL}/*`] });
    expect((await registry.sync()).removed).toEqual([GMAIL]);
    expect((await settings.get()).sites).toEqual({});
    expect(registered.size).toBe(0);
  });

  it('sync leaves other extensions-style registrations alone and replaces stale ones', async () => {
    const { registry, settings, registered } = setup({ granted: [`${GMAIL}/*`] });
    await settings.update((s) => ({
      ...s,
      sites: { [GMAIL]: { live: true, formality: 'neutral' } },
    }));
    registered.set('someone-else', { id: 'someone-else', matches: ['https://x.test/*'] });
    registered.set(scriptIdFor(GMAIL), { id: scriptIdFor(GMAIL), matches: ['https://old.test/*'] });
    await registry.sync();
    expect(registered.get('someone-else')).toBeDefined();
    expect(registered.get(scriptIdFor(GMAIL))?.matches).toEqual(['https://mail.google.com/*']);
  });

  it('EXT-04: a permission removed in chrome://extensions disables the site and clears open tabs', async () => {
    const { registry, settings, registered, granted, sent } = setup({
      granted: [`${GMAIL}/*`, `${CLAUDE}/*`],
      tabs: [{ id: 5, url: 'https://claude.ai/new' }],
    });
    await registry.enable(GMAIL);
    await registry.enable(CLAUDE);
    granted.delete(`${CLAUDE}/*`);
    expect(await registry.onPermissionsRemoved()).toEqual([CLAUDE]);
    expect(Object.keys((await settings.get()).sites)).toEqual([GMAIL]);
    expect([...registered.keys()]).toEqual([scriptIdFor(GMAIL)]);
    expect(sent).toContainEqual({ tabId: 5, message: { type: 'site.disabled', origin: CLAUDE } });
  });

  it('a permission change that keeps every site changes nothing', async () => {
    const { registry, settings } = setup({ granted: [`${GMAIL}/*`] });
    await registry.enable(GMAIL);
    expect(await registry.onPermissionsRemoved()).toEqual([]);
    expect(Object.keys((await settings.get()).sites)).toEqual([GMAIL]);
  });

  it('EXT-02: after install or update, open tabs of enabled sites get the content script', async () => {
    const { registry, settings, injected } = setup({
      granted: [`${GMAIL}/*`],
      tabs: [
        { id: 1, url: 'https://mail.google.com/a' },
        { id: 2, url: 'https://mail.google.com/b' },
        { id: 3, url: 'https://news.test/' },
      ],
    });
    await settings.update((s) => ({
      ...s,
      sites: { [GMAIL]: { live: true, formality: 'neutral' } },
    }));
    expect(await registry.injectIntoOpenTabs()).toBe(2);
    expect(injected.map((i) => i.tabId)).toEqual([1, 2]);
  });

  it('EXT-02: a tab that refuses the injection is skipped quietly', async () => {
    const { registry, settings } = setup({
      granted: [`${GMAIL}/*`],
      tabs: [{ id: 1, url: 'https://mail.google.com/a' }],
      failInject: true,
    });
    await settings.update((s) => ({
      ...s,
      sites: { [GMAIL]: { live: true, formality: 'neutral' } },
    }));
    expect(await registry.injectIntoOpenTabs()).toBe(0);
  });

  it('no enabled site means no tab query and no injection', async () => {
    const { registry, injected } = setup({ tabs: [{ id: 1, url: 'https://mail.google.com/' }] });
    expect(await registry.injectIntoOpenTabs()).toBe(0);
    expect(injected).toEqual([]);
  });

  it('broadcast skips tabs without an ID and survives a failing tab query', async () => {
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    const failing = createSiteRegistry({
      scripting: {} as ScriptingApi,
      permissions: {
        contains: () => Promise.reject(new Error('x')),
        remove: () => Promise.resolve(true),
      },
      tabs: {
        query: () => Promise.reject(new Error('no tabs')),
        sendMessage: () => Promise.resolve(),
      },
      settings,
      log: createLogger(),
    });
    await expect(failing.broadcast({ type: 'config.changed' })).resolves.toBeUndefined();
    expect(await failing.enable(GMAIL)).toBe(false);

    const sent: number[] = [];
    const partial = createSiteRegistry({
      scripting: {} as ScriptingApi,
      permissions: { contains: () => Promise.resolve(true), remove: () => Promise.resolve(true) },
      tabs: {
        query: () => Promise.resolve([{}, { id: 4 }]),
        sendMessage: (id) => {
          sent.push(id);
          return Promise.reject(new Error('Receiving end does not exist'));
        },
      },
      settings,
      log: createLogger(),
    });
    await partial.broadcast({ type: 'config.changed' });
    expect(sent).toEqual([4]);
  });
});
