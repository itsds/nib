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

export function createLayer(options: LayerOptions): Layer {
  const doc = options.doc ?? document;
  const host = doc.createElement(NIB_HOST_TAG);
  // The host takes no space and no clicks; the UI inside positions itself.
  host.setAttribute(
    'style',
    'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none;',
  );
  const root = host.attachShadow({ mode: options.mode ?? 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(options.css);
  root.adoptedStyleSheets = [sheet];
  const mount = doc.createElement('div');
  mount.className = 'nib-layer';
  mount.dataset.theme = 'auto';
  root.append(mount);
  (doc.documentElement ?? doc.body).append(host);

  return {
    host,
    root,
    mount,
    setTheme(theme) {
      mount.dataset.theme = theme;
    },
    destroy() {
      host.remove();
    },
  };
}
