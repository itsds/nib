import { browser } from 'wxt/browser';
import { type CheckEngine, serverPattern, usesLanguageTool } from '../../shared/engine-settings';
import { NibError } from '../../shared/errors';
import { type ResponseOf, type SendFn, sendRequest } from '../../shared/messages';
import { accessNeeded } from '../../shared/server-access';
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

export type ServerTestOutcome = ResponseOf<'server.test'>;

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

/** The parts of chrome.permissions Test connection needs. */
export interface TestPermissions extends RequestPermissions {
  remove(permissions: { origins: string[] }): Promise<boolean>;
}

export interface TestDeps {
  permissions?: TestPermissions;
  /** The settings as they are after the test. */
  current: () => Promise<Settings>;
  send?: SendFn;
}

/**
 * Options → Test connection: Chrome is asked for access to the address you
 * typed (Nib can't reach it otherwise), then the background sends a fixed
 * sentence there, never your text. Access nothing else needs (Claude still
 * chosen, or another address) is given back straight after (LTE-08).
 */
export async function testServer(url: string, deps: TestDeps): Promise<ServerTestOutcome> {
  const permissions = deps.permissions ?? browser.permissions;
  if (!(await requestServerAccess(url, permissions))) return { ok: false, code: 'LT_NO_ACCESS' };
  let result: ServerTestOutcome;
  try {
    result = await sendRequest({ type: 'server.test', url }, deps.send);
  } catch (error) {
    result = { ok: false, code: error instanceof NibError ? error.code : 'UNKNOWN' };
  }
  const pattern = serverPattern(url);
  const settings = await deps.current().catch(() => null);
  if (settings && !accessNeeded(settings, pattern)) {
    await permissions.remove({ origins: [pattern] }).catch(() => false);
  }
  return result;
}
