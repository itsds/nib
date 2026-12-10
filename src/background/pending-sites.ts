import { originPattern } from '../shared/sites';
import type { KeyValueArea } from '../shared/storage';

/**
 * Sites you just chose to turn on in the popup, waiting for the browser's
 * access prompt (docs/PLAN.md task 6a.4, FFX-03). Firefox may close the popup
 * when its prompt opens, and the popup's own "turn it on" never runs. So the
 * popup notes the site here first, and when access to exactly that site is
 * given within a few minutes, the background turns it on. Access given in
 * about:addons, with nothing noted, turns nothing on (FFX-04, PRV-01).
 *
 * Kept in storage.session: Firefox may stop the event page while the
 * prompt is open (FFX-02), and content scripts can't read it.
 */

const PENDING_KEY = 'nib.pendingSites';

/** How long a noted site waits for its access. */
export const PENDING_MS = 5 * 60_000;

export interface PendingSites {
  note(origin: string): Promise<void>;
  /** The noted sites whose access was just given; they are no longer noted. */
  take(grantedPatterns: readonly string[]): Promise<string[]>;
}

export function createPendingSites(area: KeyValueArea, now: () => number = Date.now): PendingSites {
  async function read(): Promise<Record<string, number>> {
    const value = (await area.get(PENDING_KEY))[PENDING_KEY];
    const live: Record<string, number> = {};
    if (value && typeof value === 'object') {
      for (const [origin, until] of Object.entries(value as Record<string, unknown>)) {
        if (typeof until === 'number' && until > now()) live[origin] = until;
      }
    }
    return live;
  }

  return {
    async note(origin) {
      const pending = await read();
      pending[origin] = now() + PENDING_MS;
      await area.set({ [PENDING_KEY]: pending });
    },
    async take(grantedPatterns) {
      const pending = await read();
      const taken = Object.keys(pending).filter((origin) =>
        grantedPatterns.includes(originPattern(origin)),
      );
      for (const origin of taken) delete pending[origin];
      await area.set({ [PENDING_KEY]: pending });
      return taken;
    },
  };
}
