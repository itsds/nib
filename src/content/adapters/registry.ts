import type { Field } from '../fields/eligibility';
import type { Adapter, AdapterOptions } from './adapter';
import { ContentEditableAdapter } from './contenteditable';
import { quirkFor } from './quirks';
import { TextareaAdapter } from './textarea';

/**
 * The adapters of one frame: one per field you have used, kept in a WeakMap
 * (docs/PLAN.md section 3.3, step 1).
 *
 * A field that leaves the page (compose closed, message sent, route change)
 * has its adapter destroyed: observers disconnected, pending work cancelled
 * through its signal (FLD-13). A site that re-creates the editor element
 * while you type (a React remount) gets a new adapter for the new element,
 * found at focus, and the old one goes with the old element (FLD-21).
 *
 * One MutationObserver watches for removals, on the document and on each
 * shadow root that holds a field. It only checks `isConnected` on the few
 * adapters there are; it reads no text and no layout.
 */

export type AttachOptions = Pick<AdapterOptions, 'liveCheck'>;

export interface AdapterRegistry {
  /** The field's adapter: the existing one, or a new one. */
  attach(field: Field, options?: AttachOptions): Adapter;
  get(el: Element): Adapter | null;
  all(): Adapter[];
  destroyAll(): void;
}

export interface RegistryOptions {
  doc?: Document;
  mirrorHost: () => HTMLElement;
  onCreate?: (adapter: Adapter) => void;
  /** After a field left the page and its adapter was destroyed. */
  onRemoved?: (adapter: Adapter) => void;
}

export function createAdapterRegistry(options: RegistryOptions): AdapterRegistry {
  const doc = options.doc ?? document;
  const byElement = new WeakMap<Element, Adapter>();
  const live = new Set<Adapter>();
  /** Watches for removals while there is at least one adapter, with the roots it watches. */
  let watcher: { observer: MutationObserver; roots: WeakSet<Node> } | null = null;

  function sweep(): void {
    for (const adapter of [...live]) {
      if (adapter.el.isConnected) continue;
      drop(adapter);
      options.onRemoved?.(adapter);
    }
  }

  function watch(root: Node): void {
    watcher ??= { observer: new MutationObserver(sweep), roots: new WeakSet() };
    if (watcher.roots.has(root)) return;
    watcher.roots.add(root);
    watcher.observer.observe(root, { childList: true, subtree: true });
  }

  function drop(adapter: Adapter): void {
    adapter.destroy();
    live.delete(adapter);
    if (byElement.get(adapter.el) === adapter) byElement.delete(adapter.el);
    if (!live.size && watcher) {
      // An observer can't stop watching one target: start over with none.
      watcher.observer.disconnect();
      watcher = null;
    }
  }

  return {
    attach(field, attach = {}) {
      const existing = byElement.get(field.el);
      if (existing && !existing.destroyed) return existing;
      const adapterOptions: AdapterOptions = { mirrorHost: options.mirrorHost, ...attach };
      let adapter: Adapter;
      if (field.el instanceof HTMLTextAreaElement || field.el instanceof HTMLInputElement) {
        adapter = new TextareaAdapter(field.el, adapterOptions);
      } else {
        const quirk = quirkFor(field.el);
        adapter = new ContentEditableAdapter(
          field.el,
          quirk ? { ...adapterOptions, quirk } : adapterOptions,
        );
      }
      byElement.set(field.el, adapter);
      live.add(adapter);
      watch(doc);
      // A shadow root's insides are not part of the document's subtree (FLD-09).
      const root = field.el.getRootNode();
      if (root instanceof ShadowRoot) watch(root);
      options.onCreate?.(adapter);
      return adapter;
    },
    get(el) {
      const adapter = byElement.get(el);
      return adapter && !adapter.destroyed ? adapter : null;
    },
    all: () => [...live],
    destroyAll() {
      for (const adapter of [...live]) drop(adapter);
    },
  };
}
