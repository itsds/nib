import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { createToolbar } from '../background/badge';
import { DICTIONARY_MENU_ID, MENU_ID, createCommands, createMenus } from '../background/commands';
import { createDictionaryMenu } from '../background/dictionary-menu';
import { createEngine } from '../background/engine-factory';
import { createBudget } from '../background/budget';
import { createCheckCache } from '../background/cache';
import { createCheckHandlers, ownerOf } from '../background/check';
import { createDesktopConnection, type NativePort } from '../background/desktop';
import { createDiagnostics } from '../background/diagnostics';
import { createDismissStore } from '../background/dismissed';
import { createHandlers, currentKeyState } from '../background/handlers';
import { createKeyStatusStore } from '../background/key-status';
import { createOptionsOpener } from '../background/options-page';
import { createCheckQueue } from '../background/queue';
import { LanguageToolEngine } from '../engine/languagetool';
import { LT_CHECKS_PER_MINUTE } from '../shared/constants';
import { checkNeedsKey, serverPattern } from '../shared/engine-settings';
import { createRewritePortHandler } from '../background/rewrite-port';
import { createRouter } from '../background/router';
import { createSecretStore, secretArea } from '../background/secrets';
import { createPendingSites } from '../background/pending-sites';
import { releaseServerAccess } from '../background/server-access';
import { type ScriptingApi, createSiteRegistry } from '../background/sites';
import { createTestHook } from '../background/test-hook';
import { log } from '../shared/log';
import { BROWSER, restrictLocalStorage } from '../shared/platform';
import { createSettingsStore } from '../shared/settings';
import { sessionArea } from '../shared/storage';
import { onDebugOverlayChange, readDebugOverlay } from '../debug/flag';
import { withAddresses } from '../shared/tab-address';

export default defineBackground(() => {
  // Content scripts can't read chrome.storage.local, where the API key lives.
  // They get the few settings they need through messages (PLAN 3.10, rule 1).
  // Firefox can't hide it, so there the key lives elsewhere (FFX-01).
  void restrictLocalStorage(browser.storage.local).catch(() =>
    log.error('diag', { kind: 'storage.access-level', ok: false }),
  );

  const settings = createSettingsStore();
  // Chrome: storage.local. Firefox: the extension's IndexedDB (FFX-01).
  const secrets = createSecretStore(
    secretArea(BROWSER, () => log.error('diag', { kind: 'secret.indexeddb', ok: false })),
  );
  const pendingSites = createPendingSites(sessionArea());
  const keyStatus = createKeyStatusStore();
  const sites = createSiteRegistry({
    scripting: browser.scripting as unknown as ScriptingApi,
    permissions: browser.permissions,
    tabs: browser.tabs,
    settings,
    log,
  });
  // The toolbar shows the key's state, and open pages hear of it: live checks
  // start once a key works and stop when it is rejected (NET-01, NET-02).
  // From 80% of a budget cap it shows "$" (task 4.5).
  const toolbar = createToolbar(browser.action);
  const onKeyStateChange = async (state: Parameters<typeof toolbar.setKey>[0]) => {
    await toolbar.setKey(state);
    await sites.broadcast({ type: 'config.changed' });
  };

  const commands = createCommands({
    tabs: browser.tabs,
    scripting: browser.scripting as unknown as Parameters<typeof createCommands>[0]['scripting'],
    openPopup: (windowId) => browser.action.openPopup(windowId === undefined ? {} : { windowId }),
    extensionOrigin: browser.runtime.getURL('/'),
    settings,
    log,
  });
  const dictionaryMenu = createDictionaryMenu({ settings, tabs: browser.tabs, log });
  if (import.meta.env.MODE === 'e2e') {
    // Chrome can leave Nib's own pages (the practice page) out of what tabs.query
    // says, so the hook also lists them from runtime.getContexts.
    const allTabs = async () => {
      const tabs = await withAddresses(await browser.tabs.query({}));
      const known = new Set(tabs.map((tab) => tab.id));
      const own = (await browser.runtime.getContexts({ contextTypes: ['TAB'] }))
        .filter((context) => context.frameId === 0 && !known.has(context.tabId))
        .map((context) => ({ id: context.tabId, url: context.documentUrl }));
      return [...tabs, ...own];
    };
    Object.assign(globalThis, {
      nibTest: createTestHook(
        commands,
        allTabs,
        browser.scripting as unknown as Parameters<typeof createTestHook>[2],
        dictionaryMenu,
      ),
    });
  }

  // The diagnostics page's buffer outlives a service worker restart (task 4.7).
  const diagnostics = createDiagnostics({ log, area: sessionArea() });
  void diagnostics.load();

  // An error's button opens Options at the setting that fixes it (task 5.5).
  const openOptions = createOptionsOpener({
    pageUrl: browser.runtime.getURL('/options.html'),
    openOptionsPage: () => browser.runtime.openOptionsPage(),
    tabs: async () =>
      (await browser.runtime.getContexts({ contextTypes: ['TAB'] })).filter(
        (context) => context.frameId === 0,
      ),
    show: (tabId, url) => browser.tabs.update(tabId, { url, active: true }),
    focusWindow: (windowId) => browser.windows.update(windowId, { focused: true }),
    create: (url) => browser.tabs.create({ url }),
  });

  const engine = createEngine();
  const budget = createBudget({ settings, onStatus: (status) => void toolbar.setBudget(status) });
  // FFX-02: an extension API call resets Firefox's idle timer; Port messages don't.
  const onActivity =
    BROWSER === 'firefox'
      ? () => void browser.runtime.getPlatformInfo().catch(() => undefined)
      : undefined;

  // The desktop helper (Phase 6b): one native port while you have it on. It
  // keeps the background alive, so the helper's hotkey works at any time.
  const runtimeWithNative = browser.runtime as unknown as {
    connectNative?: (application: string) => NativePort;
    lastError?: { message?: string } | null;
  };
  const desktop = createDesktopConnection({
    engine,
    secrets,
    settings,
    budget,
    isOnline: () => navigator.onLine,
    log,
    browser: BROWSER,
    extensionId: browser.runtime.id,
    version: browser.runtime.getManifest().version,
    hasPermission: () =>
      browser.permissions.contains({ permissions: ['nativeMessaging'] }).catch(() => false),
    connectNative: () => runtimeWithNative.connectNative?.bind(browser.runtime),
    disconnectReason: (port) =>
      (port as { error?: { message?: string } | null } | undefined)?.error?.message ??
      runtimeWithNative.lastError?.message,
    openOptions: (section) => openOptions(section),
    onActivity,
  });
  // Live checks (Phase 3): one queue for every tab, and the answers cache in storage.session.
  const checkQueue = createCheckQueue();
  // LanguageTool (Phase 6c): the real client in every build; E2E serves it a fake server.
  const server = new LanguageToolEngine();
  const serverQueue = createCheckQueue({ perMinute: LT_CHECKS_PER_MINUTE });
  const router = createRouter({
    runtimeId: browser.runtime.id,
    extensionOrigin: browser.runtime.getURL('/'),
    log,
    handlers: {
      ...createHandlers({
        secrets,
        keyStatus,
        settings,
        engine,
        log,
        isOnline: () => navigator.onLine,
        onKeyStateChange,
        sites,
        pendingSites,
        budget,
        diagnostics,
        openOptions,
        // Developer builds only (task 2.12): production builds drop the overlay.
        ...(import.meta.env.MODE !== 'production' ? { debugOverlay: readDebugOverlay } : {}),
      }),
      ...createCheckHandlers({
        settings,
        secrets,
        keyStatus,
        engine,
        server,
        hasAccess: (serverUrl) =>
          browser.permissions.contains({ origins: [serverPattern(serverUrl)] }),
        cache: createCheckCache({ area: sessionArea() }),
        dismissed: createDismissStore(),
        queue: checkQueue,
        serverQueue,
        budget,
        log,
        isOnline: () => navigator.onLine,
      }),
      'desktop.status': () => desktop.status(),
      'desktop.connect': () => desktop.connectNow(),
    },
  });

  if (import.meta.env.MODE === 'e2e') {
    // The Firefox E2E sends Options' requests through this: Playwright can't
    // drive Firefox's extension pages (task 6a.9). Same checks as a message.
    Object.assign(globalThis, {
      nibTestRequest: (message: unknown) =>
        router.handle(message, {
          id: browser.runtime.id,
          url: browser.runtime.getURL('/options.html'),
        }),
    });
  }

  async function startup(): Promise<void> {
    const { changed } = await settings.migrateStored();
    if (changed) log.info('settings.migrated');
    log.info('startup');
    await onKeyStateChange(await currentKeyState(secrets, keyStatus));
    await budget.status().catch(() => undefined);
    // Registrations survive restarts; this repairs any drift (EXT-03, EXT-04).
    await sites.sync();
  }

  // Listeners are registered synchronously so Chrome can wake the worker for them.
  browser.runtime.onMessage.addListener(router.listener);
  browser.runtime.onConnect.addListener(
    createRewritePortHandler({
      runtimeId: browser.runtime.id,
      engine,
      secrets,
      settings,
      budget,
      isOnline: () => navigator.onLine,
      log,
      ...(onActivity ? { onActivity } : {}),
    }),
  );

  browser.runtime.onInstalled.addListener(({ reason }) => {
    void createMenus({
      removeAll: () => browser.contextMenus.removeAll(),
      create: (properties) => {
        browser.contextMenus.create(properties, () => {
          // Reading lastError keeps Chrome from logging a duplicate-ID warning.
          void browser.runtime.lastError;
        });
      },
    });
    void startup().then(async () => {
      // NET-01: first run opens setup, which starts with the API key (task 4.1).
      if (reason === 'install') {
        await browser.tabs.create({ url: `${browser.runtime.getURL('/options.html')}#welcome` });
      }
      // EXT-02: tabs opened before this install or update get the new content script.
      await sites.injectIntoOpenTabs();
    });
  });

  browser.runtime.onStartup.addListener(() => {
    void startup();
  });

  // Every wake-up opens the helper's port if it is on and closed (DSK-30).
  void desktop.start();
  browser.permissions.onRemoved.addListener(({ permissions }) => {
    if (permissions?.includes('nativeMessaging')) desktop.stop();
  });

  // A closed tab's checks stop: waiting ones never start, running ones are aborted.
  browser.tabs.onRemoved.addListener((tabId) => {
    checkQueue.cancelOwner(ownerOf({ tab: { id: tabId } }));
    serverQueue.cancelOwner(ownerOf({ tab: { id: tabId } }));
  });

  // EXT-04: a site permission removed in chrome://extensions disables that site.
  browser.permissions.onRemoved.addListener(() => {
    void sites.onPermissionsRemoved();
  });
  // FFX-03: Firefox may close the popup when its prompt opens; the site you
  // chose there is turned on here once access to it is given. Access given
  // in about:addons, with nothing chosen in Nib, turns nothing on (FFX-04).
  browser.permissions.onAdded.addListener(({ origins, permissions }) => {
    if (permissions?.includes('nativeMessaging')) void desktop.start();
    void pendingSites
      .take(origins ?? [])
      .then((origins) => Promise.all(origins.map((origin) => sites.enable(origin))))
      .catch(() => undefined);
  });

  // Open pages fetch `content.config` again when settings change.
  // A missing key is no reason for "!" while LanguageTool checks (LTE-01).
  void settings
    .get()
    .then((current) => toolbar.setKeyNeeded(checkNeedsKey(current.engine.check)))
    .catch(() => undefined);
  settings.subscribe((next, previous) => {
    void sites.broadcast({ type: 'config.changed' });
    // New caps may lift or raise the toolbar's budget warning.
    void budget.status().catch(() => undefined);
    void toolbar.setKeyNeeded(checkNeedsKey(next.engine.check));
    // Access to the old server goes back once nothing needs it (LTE-08).
    void releaseServerAccess(previous, next, browser.permissions, log).catch(() => undefined);
  });
  if (import.meta.env.MODE !== 'production') {
    onDebugOverlayChange(() => {
      void sites.broadcast({ type: 'config.changed' });
    });
  }

  // The hotkey and the context menu open the panel on any page (D-08).
  browser.commands.onCommand.addListener((command, tab) => {
    void commands.onCommand(command, tab);
  });
  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_ID && tab) void commands.openPanel(tab, 'menu', info.frameId);
    if (info.menuItemId === DICTIONARY_MENU_ID) {
      void dictionaryMenu.onClick(info.selectionText, tab, info.frameId);
    }
  });
});
