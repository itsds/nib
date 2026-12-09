import { browser } from 'wxt/browser';
import { type CheckEngine, serverPattern, usesLanguageTool } from '../../shared/engine-settings';
import type { Settings } from '../../shared/settings';

/**
 * Choosing the live-check engine from the options page (Phase 6c, task 6c.4).
 * LanguageTool and hybrid send your text to your LanguageTool server, so
 * Chrome is asked for access to that server first, while the click still
 * counts as your gesture. Nib never asks for it at install (LTE-08). If you
 * say no, the engine stays as it was. Access goes back on its own when no
 * engine and no enabled site needs it (src/background/server-access.ts).
 */

export interface EngineChoice {
  check: CheckEngine;
  languageToolUrl: string;
}

export type EngineOutcome = 'saved' | 'refused' | 'invalid';

/** The parts of chrome.permissions this needs. */
export interface RequestPermissions {
  request(permissions: { origins: string[] }): Promise<boolean>;
}

/** Ask Chrome for access to the server at this address. False when it refused or you said no. */
export function requestServerAccess(
  url: string,
  permissions: RequestPermissions = browser.permissions,
): Promise<boolean> {
  return permissions.request({ origins: [serverPattern(url)] }).catch(() => false);
}

/**
 * Save a new engine or server address. For LanguageTool or hybrid, access
 * comes first: refused means nothing changed. `invalid`: the settings store
 * refused the change.
 */
export async function chooseEngine(
  next: EngineChoice,
  update: (change: (current: Settings) => Settings) => Promise<boolean>,
  permissions?: RequestPermissions,
): Promise<EngineOutcome> {
  if (usesLanguageTool(next.check)) {
    const granted = await requestServerAccess(next.languageToolUrl, permissions);
    if (!granted) return 'refused';
  }
  const saved = await update((current) => ({
    ...current,
    engine: { ...current.engine, check: next.check, languageToolUrl: next.languageToolUrl },
  }));
  return saved ? 'saved' : 'invalid';
}
