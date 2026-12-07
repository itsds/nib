import { MAX_REWRITE_CHARS } from '../shared/constants';
import type { Field } from './fields/eligibility';
import { hasRichFormatting, nodeText, rangeText } from './text';

/**
 * What a rewrite works on (docs/PLAN.md section 3.4, step 2; RWR-01).
 * - `selection`: text selected inside a field. Replace changes only that.
 * - `field`: no selection; the whole field minus quoted replies and signatures.
 * - `page`: text selected outside any field (or across fields). Copy only.
 * - `scratchpad`: nothing to work on; you paste text into the panel.
 */
export type ScopeKind = 'selection' | 'field' | 'page' | 'scratchpad';

export type { Field };

export type ApplyTarget =
  | { kind: 'text'; el: HTMLTextAreaElement | HTMLInputElement; start: number; end: number }
  | { kind: 'range'; host: HTMLElement; range: Range };

export interface Scope {
  kind: ScopeKind;
  text: string;
  field: Field | null;
  /** Where Replace and Insert below go. Null means Copy only. */
  target: ApplyTarget | null;
  /** The whole field's text when the panel opened, to detect edits before Replace (RWR-04). */
  fieldText: string;
  /** The source has formatting a plain-text rewrite will drop (RWR-11). */
  rich: boolean;
  /** Longer than Nib rewrites in one go (RWR-10). Never truncated. */
  tooLong: boolean;
}

/**
 * Gmail and Outlook reply history and signatures (TXT-13). The whole-field
 * scope stops before the first of them, so they're never rewritten.
 */
export const EXCLUDED_SELECTOR = [
  '.gmail_quote',
  '.gmail_quote_container',
  '.gmail_extra',
  '.gmail_signature',
  '.gmail_signature_prefix',
  '[data-smartmail="gmail_signature"]',
  '#appendonsend',
  '#divRplyFwdMsg',
  '[id^="divRplyFwdMsg"]',
  '#Signature',
  '[id^="Signature"]',
  'blockquote[type="cite"]',
].join(',');

/** The field's full text, as Nib reads it. */
export function fieldText(field: Field): string {
  if (field.kind === 'contenteditable') return nodeText(field.el);
  return (field.el as HTMLTextAreaElement | HTMLInputElement).value;
}

/** A Range over the field's own text: from its start to the first quote or signature. */
export function wholeFieldRange(host: HTMLElement): Range {
  const range = host.ownerDocument.createRange();
  range.selectNodeContents(host);
  const excluded = host.querySelector(EXCLUDED_SELECTOR);
  if (excluded) range.setEndBefore(excluded);
  return range;
}

function make(
  kind: ScopeKind,
  text: string,
  field: Field | null,
  target: ApplyTarget | null,
  rich = false,
): Scope {
  return {
    kind,
    text,
    field,
    target,
    fieldText: field ? fieldText(field) : '',
    rich,
    tooLong: text.length > MAX_REWRITE_CHARS,
  };
}

function textControlScope(field: Field): Scope {
  const el = field.el as HTMLTextAreaElement | HTMLInputElement;
  const value = el.value;
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? start;
  if (end > start) {
    return make('selection', value.slice(start, end), field, { kind: 'text', el, start, end });
  }
  return make('field', value, field, { kind: 'text', el, start: 0, end: value.length });
}

function inside(host: Node, node: Node): boolean {
  return host === node || host.contains(node);
}

/** The page selection as one Range, when there's a non-empty one. */
function pageSelection(doc: Document): { range: Range; text: string } | null {
  const selection = doc.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const text = selection.toString();
  if (!text.trim()) return null;
  return { range: selection.getRangeAt(0).cloneRange(), text };
}

/**
 * Work out the scope from the field you were in (if any) and the selection.
 * Reads the DOM only; it changes nothing.
 */
export function extractScope(field: Field | null, doc: Document = document): Scope {
  if (field && field.kind !== 'contenteditable') return textControlScope(field);

  const selected = pageSelection(doc);
  if (field) {
    const host = field.el;
    if (
      selected &&
      inside(host, selected.range.startContainer) &&
      inside(host, selected.range.endContainer)
    ) {
      return make(
        'selection',
        selected.text,
        field,
        { kind: 'range', host, range: selected.range },
        hasRichFormatting(selected.range),
      );
    }
    if (!selected) {
      const range = wholeFieldRange(host);
      const text = rangeText(range).replace(/^\n+/, '');
      return make('field', text, field, { kind: 'range', host, range }, hasRichFormatting(range));
    }
  }
  // A selection outside any field, or across a field's edge (USR-08): Copy only.
  if (selected) return make('page', selected.text, null, null);
  return make('scratchpad', '', null, null);
}
