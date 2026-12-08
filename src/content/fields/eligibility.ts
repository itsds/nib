/**
 * Which fields Nib may read (docs/PLAN.md section 3.10, rule 4; EDGE-CASES
 * FLD-01 to FLD-08 and FLD-17). Called at focus time and when the panel
 * opens, never inside an input or keydown handler: it reads computed style
 * and layout.
 */

export type FieldKind = 'textarea' | 'input' | 'contenteditable';

/** An eligible field: the element that holds the text, and its kind. */
export interface Field {
  el: HTMLElement;
  kind: FieldKind;
  /** False for search boxes, which are never checked live (FLD-02). */
  liveCheck?: boolean;
}

export type IneligibleReason =
  'not-editable' | 'sensitive' | 'read-only' | 'hidden' | 'code-editor' | 'opted-out' | 'nib';

export type Eligibility =
  | {
      ok: true;
      kind: FieldKind;
      /** Live checks (Phase 3) skip search boxes (FLD-02). Rewrite works in all eligible fields. */
      liveCheck: boolean;
    }
  | { ok: false; reason: IneligibleReason };

/** Layout reads, injectable so the rules can be unit tested without a layout engine. */
export interface LayoutProbe {
  style(el: Element): { display: string; visibility: string; opacity: string };
  rect(el: Element): { width: number; height: number };
}

export const domProbe: LayoutProbe = {
  style: (el) => getComputedStyle(el),
  rect: (el) => el.getBoundingClientRect(),
};

/** Smaller than this is "tiny" (FLD-07): a decoy or a collapsed field. */
export const MIN_FIELD_PX = { width: 20, height: 12 } as const;

/** Inputs whose content Nib may read. Everything else (password, email, url, tel, number, date, hidden…) is never read (FLD-03). */
const TEXT_INPUT_TYPES = new Set(['text', 'search']);

/** `autocomplete` tokens that mark secrets or payment data (FLD-04). */
const SENSITIVE_AUTOCOMPLETE = new Set(['one-time-code', 'current-password', 'new-password']);

const CODE_EDITOR_SELECTOR = ['.cm-editor', '.CodeMirror', '.monaco-editor', '.ace_editor'].join(
  ',',
);

/** Opt-outs used by Grammarly and similar tools, plus Nib's own (FLD-08). */
const OPT_OUT_SELECTOR = [
  '[data-gramm="false"]',
  '[data-gramm_editor="false"]',
  '[data-enable-grammarly="false"]',
  '[data-nib="off"]',
].join(',');

/** Nib's own UI host element. */
export const NIB_HOST_TAG = 'nib-root';

function isSensitiveAutocomplete(el: Element): boolean {
  const tokens = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
  return tokens.some((t) => t.startsWith('cc-') || SENSITIVE_AUTOCOMPLETE.has(t));
}

function isReadOnly(el: Element): boolean {
  if (
    (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) &&
    (el.readOnly || el.disabled)
  ) {
    return true;
  }
  return (
    el.getAttribute('aria-readonly') === 'true' ||
    el.getAttribute('aria-disabled') === 'true' ||
    el.hasAttribute('disabled')
  );
}

/** Hidden, transparent or tiny, here or in an ancestor (FLD-07). */
function isHidden(el: Element, probe: LayoutProbe): boolean {
  const rect = probe.rect(el);
  if (rect.width < MIN_FIELD_PX.width || rect.height < MIN_FIELD_PX.height) return true;
  const style = probe.style(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse'
  ) {
    return true;
  }
  for (let node: Element | null = el; node; node = node.parentElement) {
    const { opacity } = node === el ? style : probe.style(node);
    if (Number.parseFloat(opacity) === 0) return true;
  }
  return false;
}

function kindOf(el: Element): FieldKind | null {
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLInputElement) return 'input';
  if (el instanceof HTMLElement && el.isContentEditable) return 'contenteditable';
  return null;
}

/** The rules, in order. Sensitive fields are refused before anything else is looked at. */
export function eligibility(el: Element, probe: LayoutProbe = domProbe): Eligibility {
  if (el.closest(NIB_HOST_TAG)) return { ok: false, reason: 'nib' };
  const kind = kindOf(el);
  if (!kind) return { ok: false, reason: 'not-editable' };

  if (kind === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase() || 'text';
    if (!TEXT_INPUT_TYPES.has(type)) return { ok: false, reason: 'sensitive' };
  }
  if (isSensitiveAutocomplete(el)) return { ok: false, reason: 'sensitive' };
  if (isReadOnly(el)) return { ok: false, reason: 'read-only' };
  if (el.closest(OPT_OUT_SELECTOR)) return { ok: false, reason: 'opted-out' };
  if (el.closest(CODE_EDITOR_SELECTOR)) return { ok: false, reason: 'code-editor' };
  // FLD-17: an <input> that turned spellcheck off is respected. The main
  // editor (textarea, contenteditable) of an enabled site is still supported.
  if (kind === 'input' && el.getAttribute('spellcheck') === 'false') {
    return { ok: false, reason: 'opted-out' };
  }
  if (isHidden(el, probe)) return { ok: false, reason: 'hidden' };

  const search =
    kind === 'input' &&
    ((el.getAttribute('type') ?? '').toLowerCase() === 'search' ||
      el.getAttribute('role') === 'searchbox');
  return { ok: true, kind, liveCheck: !search };
}
