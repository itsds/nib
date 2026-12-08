/**
 * From an event or the focused element to the field Nib works with
 * (docs/PLAN.md section 3.3, step 1). DOM only; no layout reads.
 */

/** The real target of an event, inside open shadow roots too (FLD-09). */
export function eventTarget(event: Event): EventTarget | null {
  return event.composedPath()[0] ?? event.target;
}

/**
 * The element that holds the text: the textarea or input itself, or the
 * outermost contenteditable host around the target (FLD-15). Null when the
 * target isn't editable.
 */
export function editingHost(target: EventTarget | null): HTMLElement | null {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) return target;
  let node: Node | null = target instanceof Node ? target : null;
  if (node && !(node instanceof HTMLElement)) node = node.parentElement;
  if (!(node instanceof HTMLElement) || !node.isContentEditable) return null;
  let host: HTMLElement = node;
  while (host.parentElement?.isContentEditable) host = host.parentElement;
  return host;
}

/** The focused element, following open shadow roots. */
export function deepActiveElement(doc: Document = document): Element | null {
  let active: Element | null = doc.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}
