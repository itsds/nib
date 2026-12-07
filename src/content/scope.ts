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

/** Text nodes in `host` with visible characters, in document order, up to `stop`. */
function textNodesBefore(host: HTMLElement, stop: Element): Text[] {
  const doc = host.ownerDocument;
  const walker = doc.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (stop.contains(node)) continue;
    // DOCUMENT_POSITION_PRECEDING: `node` comes before `stop`.
    if (!(stop.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING)) break;
    if ((node.nodeValue ?? '').trim()) nodes.push(node as Text);
  }
  return nodes;
}

/**
 * A Range over the field's own text: from its start to the first quote or
 * signature. With a quote or signature, the Range starts and ends inside text
 * nodes, never between blocks, so replacing it can't merge the signature
 * into your last line.
 */
export function wholeFieldRange(host: HTMLElement): Range {
  const range = host.ownerDocument.createRange();
  range.selectNodeContents(host);
  const excluded = host.querySelector(EXCLUDED_SELECTOR);
  if (!excluded) return range;
  const nodes = textNodesBefore(host, excluded);
  const first = nodes[0];
  const last = nodes.at(-1);
  if (!first || !last) {
    range.setEnd(host, 0);
    return range;
  }
  range.setStart(first, 0);
  range.setEnd(last, last.length);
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

/** The text a target covers, as the panel shows it. */
export function targetText(target: ApplyTarget): string {
  if (target.kind === 'text') return target.el.value.slice(target.start, target.end);
  return rangeText(target.range).replace(/^\n+/, '');
}

/** A scope for a target found again, such as after you edited the field (RWR-04). */
export function scopeOfTarget(
  kind: 'selection' | 'field',
  field: Field,
  target: ApplyTarget,
): Scope {
  const rich = target.kind === 'range' && hasRichFormatting(target.range);
  return make(kind, targetText(target), field, target, rich);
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
    if (!selected)
      return scopeOfTarget('field', field, { kind: 'range', host, range: wholeFieldRange(host) });
  }
  // A selection outside any field, or across a field's edge (USR-08): Copy only.
  if (selected) return make('page', selected.text, null, null);
  return make('scratchpad', '', null, null);
}
