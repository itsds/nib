import { browser } from 'wxt/browser';

/**
 * The developer debug overlay's switch (docs/PLAN.md task 2.12). Dev, debug
 * and E2E builds only: production builds never reach this module (every
 * use is behind `import.meta.env.MODE !== 'production'`), and
 * scripts/verify-build.mjs checks that its key isn't in them.
 *
 * Kept apart from Settings, so production settings never carry it. The
 * popup writes it; content scripts can't read storage (TRUSTED_CONTEXTS),
 * so the background passes it on in `content.config`.
 */
export const DEBUG_OVERLAY_KEY = 'nib.debug.overlay';

export async function readDebugOverlay(): Promise<boolean> {
  const stored = await browser.storage.local.get(DEBUG_OVERLAY_KEY);
  return stored[DEBUG_OVERLAY_KEY] === true;
}

export async function writeDebugOverlay(on: boolean): Promise<void> {
  await browser.storage.local.set({ [DEBUG_OVERLAY_KEY]: on });
}

/** Calls `listener` when the switch changes. Returns an unsubscribe. */
export function onDebugOverlayChange(listener: (on: boolean) => void): () => void {
  const handler = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && DEBUG_OVERLAY_KEY in changes) {
      listener(changes[DEBUG_OVERLAY_KEY]?.newValue === true);
    }
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}
