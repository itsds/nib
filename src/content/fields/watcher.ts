import { deepActiveElement, editingHost, eventTarget } from './detect';
import { type Field, type LayoutProbe, domProbe, eligibility } from './eligibility';

/**
 * FieldWatcher (docs/PLAN.md section 3.3, step 1). One delegated `focusin`
 * listener in the capture phase finds fields created at any time (FLD-12).
 * Eligibility is decided at focus, never while you type.
 */
export interface FieldWatcher {
  /** The eligible field that has focus now, if any. */
  current(): Field | null;
  /** The last eligible field that had focus and is still in the page (Nib's own UI takes focus away). */
  last(): Field | null;
  /** The field to work on now: the focused one, else the last one. Re-checks eligibility (FLD-07). */
  resolve(): Field | null;
  forget(): void;
}

export interface WatcherOptions {
  doc?: Document;
  probe?: LayoutProbe;
  /** Abort to remove the listeners (the content script was invalidated or the site disabled). */
  signal: AbortSignal;
  onFocus?: (field: Field) => void;
  onBlur?: (field: Field) => void;
}

export function fieldFor(target: EventTarget | null, probe: LayoutProbe = domProbe): Field | null {
  const host = editingHost(target);
  if (!host) return null;
  const verdict = eligibility(host, probe);
  return verdict.ok ? { el: host, kind: verdict.kind, liveCheck: verdict.liveCheck } : null;
}

/** When to look again at a focused field that was hidden (FLD-07), besides transition and animation ends. */
export const HIDDEN_RECHECK_MS = [250, 1_000] as const;

export function createFieldWatcher(options: WatcherOptions): FieldWatcher {
  const doc = options.doc ?? document;
  const probe = options.probe ?? domProbe;
  const { signal } = options;
  let current: Field | null = null;
  let last: Field | null = null;
  /**
   * FLD-07: a field that has focus but is hidden, transparent or tiny, such
   * as a compose window that takes focus while its open animation runs. It
   * is looked at again when a transition or animation ends, and on two
   * timers, for as long as it keeps focus.
   */
  let waiting: { host: HTMLElement; timers: ReturnType<typeof setTimeout>[] } | null = null;

  function focus(field: Field): void {
    current = field;
    last = field;
    options.onFocus?.(field);
  }

  function stopWaiting(): void {
    for (const timer of waiting?.timers ?? []) clearTimeout(timer);
    waiting = null;
  }

  function recheck(): void {
    if (!waiting) return;
    const active = deepActiveElement(doc);
    if (editingHost(active) !== waiting.host) {
      stopWaiting();
      return;
    }
    const field = fieldFor(active, probe);
    if (field) {
      stopWaiting();
      focus(field);
    }
  }

  /**
   * The same focus event reaches the document and the shadow roots Nib also
   * listens on; it is handled once.
   */
  const seen = new WeakSet<Event>();
  /** Open shadow roots Nib listens on for focus (FLD-22). */
  const roots = new WeakSet<ShadowRoot>();

  /**
   * FLD-22: when focus moves between two fields inside the same shadow root,
   * the focus events stop at that root and never reach the document. So Nib
   * also listens on every open shadow root a focused element is in.
   */
  function listenInRoots(event: Event): void {
    for (const node of event.composedPath()) {
      if (!(node instanceof ShadowRoot) || roots.has(node)) continue;
      roots.add(node);
      listen(node);
    }
  }

  function onFocusIn(event: Event): void {
    if (seen.has(event)) return;
    seen.add(event);
    listenInRoots(event);
    stopWaiting();
    const host = editingHost(eventTarget(event));
    if (!host) return;
    const verdict = eligibility(host, probe);
    if (verdict.ok) {
      focus({ el: host, kind: verdict.kind, liveCheck: verdict.liveCheck });
    } else if (verdict.reason === 'hidden') {
      waiting = { host, timers: HIDDEN_RECHECK_MS.map((ms) => setTimeout(recheck, ms)) };
    }
  }

  function onFocusOut(event: Event): void {
    if (seen.has(event)) return;
    seen.add(event);
    const target = eventTarget(event);
    if (current && target instanceof Node && current.el.contains(target)) {
      const left = current;
      current = null;
      options.onBlur?.(left);
    }
  }

  function listen(root: Document | ShadowRoot): void {
    root.addEventListener('focusin', onFocusIn, { capture: true, signal });
    root.addEventListener('focusout', onFocusOut, { capture: true, signal });
  }

  listen(doc);
  for (const type of ['transitionend', 'animationend'] as const) {
    doc.addEventListener(type, recheck, { capture: true, passive: true, signal });
  }
  signal.addEventListener('abort', stopWaiting);

  function alive(field: Field | null): Field | null {
    if (!field?.el.isConnected) return null;
    const verdict = eligibility(field.el, probe);
    return verdict.ok ? { el: field.el, kind: verdict.kind, liveCheck: verdict.liveCheck } : null;
  }

  return {
    // A field that left the page is no longer current (no focusout fires for it).
    current: () => (current?.el.isConnected ? current : null),
    last: () => (last?.el.isConnected ? last : null),
    resolve() {
      // Nib may be injected after you focused the field (activeTab), so look at focus too.
      return alive(current) ?? fieldFor(deepActiveElement(doc), probe) ?? alive(last);
    },
    forget() {
      current = null;
      last = null;
    },
  };
}
