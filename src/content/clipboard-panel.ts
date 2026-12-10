import { h, render } from 'preact';
import { browser } from 'wxt/browser';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import type { OptionsSection } from '../shared/constants';
import { log } from '../shared/log';
import { type ResponseOf, pushSchema, sendRequest } from '../shared/messages';
import { clipboardKeys } from '../shared/platform';
import { connectRewrite } from '../shared/rewrite-client';
import { panelPlacement } from './badge-position';
import { copyText } from './clipboard';
import { type Layer, createLayer } from './layer';
import { App, type AppState } from './ui/App';
import type { PanelActions } from './ui/RewritePanel';
import css from './ui/styles.css?inline';

/**
 * Nib on a canvas editor's page (docs/PLAN.md, Phase 6d): Google Docs,
 * Sheets, Slides, Drawings, Figma. Nib can't read their text, and here it
 * reads nothing at all (CLP-02, PLAN 3.10 rule 5): no field watcher, no
 * selection, no Badge, no live checks, and no Applier, so it never edits the
 * page either. This module imports none of that code (ESLint enforces it).
 *
 * The hotkey opens the clipboard panel in Nib's own layer: you paste the text
 * you copied into its box, choose a mode, and **Copy** takes the rewrite back
 * to the clipboard and you back to your document, where you paste it
 * yourself. The text is in the panel's memory only, and goes to the
 * background only when you choose a mode (CLP-03, CLP-09).
 */

export interface NibClipboardPanel {
  destroy(): void;
}

type Config = ResponseOf<'content.config'>;

const TOAST_MS = 6_000;

export function startClipboardPanel(ctx: ContentScriptContext): NibClipboardPanel {
  let layer: Layer | null = null;
  let state: AppState = { badge: null, panel: null, toast: null };
  let theme: Config['theme'] = 'auto';
  let keyMissing = false;
  /** Where focus was when the panel opened: your document's own text box (CLP-06). */
  let session: { restore: () => void } | null = null;
  let panelKey = 0;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;
  const life = new AbortController();
  const keys = clipboardKeys();

  function ensureLayer(): Layer {
    if (!layer) {
      // E2E builds keep the shadow root open so Playwright can see the UI.
      layer = createLayer({ css, mode: import.meta.env.MODE === 'e2e' ? 'open' : 'closed' });
      layer.setTheme(theme);
    }
    return layer;
  }

  function paint(): void {
    if (destroyed) return;
    if (!layer && !state.panel && !state.toast) return;
    render(h(App, { state, onBadge: () => undefined }), ensureLayer().mount);
  }

  function set(patch: Partial<AppState>): void {
    state = { ...state, ...patch };
    paint();
  }

  function toast(text: string, ok: boolean): void {
    clearTimeout(toastTimer);
    set({ toast: { id: Date.now(), text, ok } });
    toastTimer = setTimeout(() => set({ toast: null }), TOAST_MS);
  }

  function invalid(): boolean {
    if (ctx.isInvalid) {
      destroy();
      return true;
    }
    return false;
  }

  async function loadConfig(): Promise<void> {
    try {
      const config = await sendRequest({ type: 'content.config' });
      theme = config.theme;
      keyMissing = config.keyState === 'missing';
      layer?.setTheme(theme);
      // The hotkey that injected this script opens the panel before the
      // answer comes: say "Add your key" as soon as it does (CLP-19).
      if (state.panel && state.panel.keyMissing !== keyMissing) {
        set({ panel: { ...state.panel, keyMissing } });
      }
    } catch {
      invalid();
    }
  }

  function openOptions(section?: OptionsSection): void {
    void sendRequest({ type: 'options.open', ...(section ? { section } : {}) }).catch(() =>
      invalid(),
    );
  }

  /**
   * Focus goes back to the element that had it, so the editor keeps its own
   * selection and Ctrl+V lands there (CLP-06, CLP-17). An element reference
   * only: nothing in it is read.
   */
  function restorerFor(previous: Element | null): () => void {
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }

  function actions(): PanelActions {
    return {
      copy: (text) => copyText(text, layer),
      // CLP-06: copied, so back to your document, which pastes it.
      afterCopy: () => {
        closePanel(true);
        toast(`Copied. Press ${keys.paste} in your document.`, true);
      },
      openOptions,
      close: () => closePanel(true),
    };
  }

  function openPanel(): void {
    if (invalid()) return;
    session = { restore: restorerFor(document.activeElement) };
    const place = panelPlacement(null, { width: window.innerWidth, height: window.innerHeight });
    panelKey += 1;
    set({
      panel: {
        key: panelKey,
        // CLP-08: a fresh, empty box every time; nothing from the page.
        source: { kind: 'clipboard', text: '', rich: false, tooLong: false, site: null },
        actions: actions(),
        connect: connectRewrite,
        variant: 'page',
        keyMissing,
        style: {
          left: `${place.left}px`,
          top: `${place.top ?? 8}px`,
          maxHeight: `${place.maxHeight}px`,
        },
      },
    });
    log.debug('command', { kind: 'panel.open-clipboard' });
  }

  /** Unmounting the panel cancels its rewrite (RWR-03, CLP-17). */
  function closePanel(restoreFocus: boolean): void {
    if (!session) return;
    const { restore } = session;
    session = null;
    set({ panel: null });
    if (restoreFocus) restore();
  }

  function togglePanel(): void {
    // USR-07, CLP-08: the hotkey twice closes the panel; never two panels.
    if (session) closePanel(true);
    else openPanel();
  }

  function destroy(): void {
    if (destroyed) return;
    closePanel(false);
    destroyed = true;
    life.abort();
    clearTimeout(toastTimer);
    if (layer) {
      render(null, layer.mount);
      layer.destroy();
      layer = null;
    }
    try {
      browser.runtime.onMessage.removeListener(onPush);
    } catch {
      // The extension context is already gone.
    }
  }

  function onPush(
    message: unknown,
    sender: { id?: string | undefined },
    sendResponse: (response: unknown) => void,
  ): boolean | undefined {
    if (sender.id !== browser.runtime.id) return undefined;
    const parsed = pushSchema.safeParse(message);
    if (!parsed.success) return undefined;
    const push = parsed.data;
    switch (push.type) {
      case 'nib.ping':
        sendResponse({ pong: true });
        return undefined;
      case 'panel.toggle':
        // Frames inside a canvas page run nothing, so focus there counts here.
        if (push.target === 'focused' && !document.hasFocus()) return undefined;
        togglePanel();
        sendResponse({ handled: true });
        return undefined;
      case 'config.changed':
        void loadConfig();
        return undefined;
      default:
        // Live checks, cards and the dictionary toast don't exist here.
        return undefined;
    }
  }

  // RWR-15: the editor moved to another document without loading a page.
  window.addEventListener('popstate', () => closePanel(false), { signal: life.signal });
  window.addEventListener('hashchange', () => closePanel(false), { signal: life.signal });

  browser.runtime.onMessage.addListener(onPush);
  ctx.onInvalidated(destroy);
  void loadConfig();

  return { destroy };
}
