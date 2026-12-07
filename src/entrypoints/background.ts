import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { showKeyState } from '../background/badge';
import { createEngine } from '../background/engine-factory';
import { createHandlers, currentKeyState } from '../background/handlers';
import { createKeyStatusStore } from '../background/key-status';
import { createRouter } from '../background/router';
import { createSecretStore } from '../background/secrets';
import { log } from '../shared/log';
import { createSettingsStore } from '../shared/settings';

export default defineBackground(() => {
  const settings = createSettingsStore();
  const secrets = createSecretStore();
  const keyStatus = createKeyStatusStore();
  const onKeyStateChange = (state: Parameters<typeof showKeyState>[1]) =>
    showKeyState(browser.action, state);

  const router = createRouter({
    runtimeId: browser.runtime.id,
    extensionOrigin: browser.runtime.getURL('/'),
    log,
    handlers: createHandlers({
      secrets,
      keyStatus,
      settings,
      engine: createEngine(),
      log,
      isOnline: () => navigator.onLine,
      onKeyStateChange,
    }),
  });

  async function startup(): Promise<void> {
    const { changed } = await settings.migrateStored();
    if (changed) log.info('settings.migrated');
    log.info('startup');
    await onKeyStateChange(await currentKeyState(secrets, keyStatus));
  }

  // Listeners are registered synchronously so Chrome can wake the worker for them.
  browser.runtime.onMessage.addListener(router.listener);

  browser.runtime.onInstalled.addListener(({ reason }) => {
    void startup().then(async () => {
      // NET-01: first run asks for the API key.
      if (reason === 'install') await browser.runtime.openOptionsPage();
    });
  });

  browser.runtime.onStartup.addListener(() => {
    void startup();
  });

  // No popup until Phase 1: the toolbar button opens the options page.
  browser.action.onClicked.addListener(() => {
    void browser.runtime.openOptionsPage();
  });

  // The hotkeys are declared now and get their actions in Phase 1.
  browser.commands.onCommand.addListener((command) => {
    log.info('command', { kind: command });
  });
});
