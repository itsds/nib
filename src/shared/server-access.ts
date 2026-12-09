import { serverPattern, usesLanguageTool } from './engine-settings';
import type { Settings } from './settings';
import { isOriginEnabled, originPattern } from './sites';

/**
 * Which host access the settings need for your LanguageTool server (LTE-08).
 * Pure: the background gives access back with it, and Options asks it after
 * a Test connection made with Claude still chosen.
 */

/** The match pattern your LanguageTool server needs, or null while Claude checks alone. */
export function serverAccess(settings: Settings): string | null {
  return usesLanguageTool(settings.engine.check)
    ? serverPattern(settings.engine.languageToolUrl)
    : null;
}

/**
 * Does anything still need access to this pattern: the engine's server, or
 * an enabled site on the same host? Chrome's patterns carry no port, so a
 * site on localhost:3000 and a server on localhost:8081 share one.
 */
export function accessNeeded(settings: Settings, pattern: string): boolean {
  if (serverAccess(settings) === pattern) return true;
  return Object.keys(settings.sites).some(
    (origin) => isOriginEnabled(settings, origin) && originPattern(origin) === pattern,
  );
}
