import { browser } from 'wxt/browser';
import { sendRequest } from '../../shared/messages';
import { originPattern } from '../../shared/sites';

/**
 * Turning sites on and off from the options page (tasks 4.1 and 4.2).
 * Chrome asks for access first, while the click still counts as your
 * gesture; the background then registers Nib for the sites it was given
 * (PRV-01: Nib reads only where you said yes).
 */

export interface EnableOutcome {
  enabled: string[];
  /** Chrome refused, or you said no in its prompt. */
  refused: string[];
}

export async function enableOrigins(origins: readonly string[]): Promise<EnableOutcome> {
  if (origins.length === 0) return { enabled: [], refused: [] };
  // One prompt for all of them.
  const granted = await browser.permissions
    .request({ origins: origins.map(originPattern) })
    .catch(() => false);
  if (!granted) return { enabled: [], refused: [...origins] };
  const enabled: string[] = [];
  const refused: string[] = [];
  for (const origin of origins) {
    try {
      const result = await sendRequest({ type: 'site.toggle', origin, enabled: true });
      (result.enabled ? enabled : refused).push(origin);
    } catch {
      refused.push(origin);
    }
  }
  return { enabled, refused };
}

export async function disableOrigins(origins: readonly string[]): Promise<void> {
  for (const origin of origins) {
    await sendRequest({ type: 'site.toggle', origin, enabled: false });
  }
}
