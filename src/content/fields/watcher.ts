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

export function createFieldWatcher(options: WatcherOptions): FieldWatcher {
  const doc = options.doc ?? document;
  const probe = options.probe ?? domProbe;
  let current: Field | null = null;
  let last: Field | null = null;

  doc.addEventListener(
    'focusin',
    (event) => {
      const field = fieldFor(eventTarget(event), probe);
      if (field) {
        current = field;
        last = field;
        options.onFocus?.(field);
      }
    },
    { capture: true, signal: options.signal },
  );

  doc.addEventListener(
    'focusout',
    (event) => {
      if (
        current &&
        eventTarget(event) instanceof Node &&
        current.el.contains(eventTarget(event) as Node)
      ) {
        const left = current;
        current = null;
        options.onBlur?.(left);
      }
    },
    { capture: true, signal: options.signal },
  );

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
