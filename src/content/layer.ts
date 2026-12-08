import { NIB_HOST_TAG } from './fields/eligibility';

/**
 * Nib's own layer on a page (docs/PLAN.md sections 3.1 and 3.10, rule 10):
 * one `<nib-root>` element on <html>, never inside an editor, with a Shadow
 * DOM that holds every Nib element. Site CSS can't reach in and Nib's CSS
 * can't leak out (OVL-11). Styles use a constructable stylesheet, so no
 * <style> text is injected into the page.
 */
export interface Layer {
  host: HTMLElement;
  root: ShadowRoot;
  /** Where the UI renders. */
  mount: HTMLElement;
  setTheme(theme: 'auto' | 'light' | 'dark'): void;
  destroy(): void;
}

export interface LayerOptions {
  doc?: Document;
  css: string;
  /**
   * Closed in production so page scripts can't read or drive Nib's UI. The
   * E2E build keeps it open: Playwright can only see into open shadow roots.
   */
  mode?: ShadowRootMode;
}

/** Can Nib's layer go inside this element? Never inside an editor (PLAN 3.10, rule 10). */
function canHold(el: Element): boolean {
  if (el instanceof HTMLElement && el.isContentEditable) return false;
  return !(
    el instanceof HTMLIFrameElement ||
    el instanceof HTMLVideoElement ||
    el instanceof HTMLCanvasElement ||
    el instanceof HTMLImageElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLInputElement
  );
}

const HOST_STYLE = [
  'all: initial',
  'display: block',
  'position: fixed',
  'top: 0',
  'left: 0',
  'width: 0',
  'height: 0',
  'margin: 0',
  'padding: 0',
  'border: 0',
  'overflow: visible',
  'z-index: 2147483647',
  'pointer-events: none',
]
  .map((rule) => `${rule} !important;`)
  .join(' ');

export function createLayer(options: LayerOptions): Layer {
  const doc = options.doc ?? document;
  const host = doc.createElement(NIB_HOST_TAG);
  // The host takes no space and no clicks; the UI inside positions itself.
  // Each rule is !important: inline !important beats any site rule, even a
  // `* { … !important }` one that matches the host (OVL-22).
  host.setAttribute('style', HOST_STYLE);
  const root = host.attachShadow({ mode: options.mode ?? 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(options.css);
  root.adoptedStyleSheets = [sheet];
  const mount = doc.createElement('div');
  mount.className = 'nib-layer';
  mount.dataset.theme = 'auto';
  root.append(mount);
  const home = doc.documentElement ?? doc.body;
  home.append(host);

  // OVL-20: in fullscreen only the fullscreen element shows, so the layer
  // moves into it, unless it is an editor itself or can't hold children.
  const onFullscreen = () => {
    const target = doc.fullscreenElement;
    const parent = target && canHold(target) ? target : home;
    if (host.parentNode !== parent) parent.append(host);
  };
  doc.addEventListener('fullscreenchange', onFullscreen);

  return {
    host,
    root,
    mount,
    setTheme(theme) {
      mount.dataset.theme = theme;
    },
    destroy() {
      doc.removeEventListener('fullscreenchange', onFullscreen);
      host.remove();
    },
  };
}
