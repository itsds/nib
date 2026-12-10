import { browser } from 'wxt/browser';
import { type SendFn, sendRequest } from '../../shared/messages';
import { originPattern } from '../../shared/sites';

/**
 * Turning sites on and off from the options page (tasks 4.1 and 4.2).
 * The browser asks for access first, while the click still counts as your
 * gesture; the background then registers Nib for the sites it was given
 * (PRV-01: Nib reads only where you said yes). Firefox honours the request
 * only before the click's first `await` (FFX-03), so it always comes first.
 */

export interface EnableOutcome {
  enabled: string[];
  /** The browser refused, or you said no in its prompt. */
  refused: string[];
}

/** The parts of `permissions` this needs. */
export interface RequestPermissions {
  request(permissions: { origins: string[] }): Promise<boolean>;
}

export interface SiteActionDeps {
  permissions?: RequestPermissions;
  send?: SendFn;
}

/**
 * Ask for access to these sites, in one prompt. Call it before anything
 * else the click awaits (FFX-03). Nothing to ask for counts as given.
 */
export function askAccess(
  origins: readonly string[],
  permissions: RequestPermissions = browser.permissions,
): Promise<boolean> {
  if (origins.length === 0) return Promise.resolve(true);
  return permissions.request({ origins: origins.map(originPattern) }).catch(() => false);
}

/** Turn on the sites `asked` got access to. */
export async function turnOn(
  origins: readonly string[],
  asked: Promise<boolean>,
  send?: SendFn,
): Promise<EnableOutcome> {
  if (origins.length === 0) return { enabled: [], refused: [] };
  if (!(await asked)) return { enabled: [], refused: [...origins] };
  const enabled: string[] = [];
  const refused: string[] = [];
  for (const origin of origins) {
    try {
      const result = await sendRequest({ type: 'site.toggle', origin, enabled: true }, send);
      (result.enabled ? enabled : refused).push(origin);
    } catch {
      refused.push(origin);
    }
  }
  return { enabled, refused };
}

export function enableOrigins(
  origins: readonly string[],
  deps: SiteActionDeps = {},
): Promise<EnableOutcome> {
  return turnOn(origins, askAccess(origins, deps.permissions), deps.send);
}

export async function disableOrigins(origins: readonly string[], send?: SendFn): Promise<void> {
  for (const origin of origins) {
    await sendRequest({ type: 'site.toggle', origin, enabled: false }, send);
  }
}

/**
 * Save the preset picker (task 4.1): access to the newly ticked sites is
 * asked first, in the click (FFX-03); then the unticked ones are turned off
 * and the ticked ones on.
 */
export function changePresets(
  add: readonly string[],
  remove: readonly string[],
  deps: SiteActionDeps = {},
): Promise<EnableOutcome> {
  const asked = askAccess(add, deps.permissions);
  return (async () => {
    try {
      await disableOrigins(remove, deps.send);
    } finally {
      // Settled either way, so a refused prompt is never left unhandled.
      await asked;
    }
    return turnOn(add, asked, deps.send);
  })();
}
