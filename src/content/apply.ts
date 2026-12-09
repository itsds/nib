import type { ApplyTarget } from './scope';
import { nodeText, normalizeForCompare, rangeText, visibleTextNodes } from './text';

/**
 * The Applier (docs/PLAN.md section 3.3, step 10, and task 1.8). The only
 * module that changes an editor's DOM (CLAUDE.md, editor safety).
 *
 * Every edit goes through a chain of strategies. After each one the field is
 * read back; if it isn't exactly what was expected, the edit is undone and
 * the next strategy is tried (APL-02, APL-03, APL-10). Native editing
 * commands are used wherever possible, so each edit is one step of the
 * editor's own undo history and the site's own listeners see real input
 * events (APL-09, RWR-16). When nothing works the field is left as it was
 * and the caller falls back to the clipboard.
 */

export type Strategy = 'insert-text' | 'setter' | 'beforeinput' | 'paste';
export type ApplyHow = 'replace' | 'insert';

export interface AppliedEdit {
  field: HTMLElement;
  strategy: Strategy;
  /** What went in, separator included for Insert below. */
  text: string;
  /** The field's text before the edit, as `currentText` reads it. */
  before: string;
  /** The field's text after it, in the same form. */
  after: string;
}

export type ApplyResult =
  | { status: 'applied'; edit: AppliedEdit; rollbacks: number }
  /** Nothing worked and the field is exactly as it was. The caller offers the clipboard. */
  | { status: 'unsupported'; rollbacks: number }
  /** The field changed in a way Nib couldn't undo. The caller says to press Ctrl+Z. */
  | { status: 'failed'; rollbacks: number };

type TextControl = HTMLTextAreaElement | HTMLInputElement;

/** Whitespace and zero-width characters, which editors add and drop between blocks. */
const SPACE = /[\s\u00a0\u200b\ufeff]/;

/** Text with all whitespace removed: contenteditable edits are compared in this form. */
export function compact(text: string): string {
  return normalizeForCompare(text).replace(/ /g, '');
}

export function isTextControl(el: Element): el is TextControl {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
}

/** The field's text in the form edits are compared in: exact for text controls, compact otherwise. */
export function currentText(field: HTMLElement): string {
  return isTextControl(field) ? field.value : compact(nodeText(field));
}

/** Text as it should go into this field: single-line inputs can't hold line breaks. */
export function prepareText(field: HTMLElement, text: string): string {
  const unix = text.replace(/\r\n?/g, '\n');
  return field instanceof HTMLInputElement ? unix.replace(/\s*\n\s*/g, ' ').trim() : unix;
}

/** What Insert below puts between your text and the rewrite. */
export function separatorFor(field: HTMLElement): string {
  return field instanceof HTMLInputElement ? ' ' : '\n\n';
}

export interface ApplyOptions {
  /**
   * Strategies for an edit inside one line, best first: the editor's quirk
   * (task 2.11). Without it the default chain is used.
   */
  strategies?: readonly Strategy[];
  /**
   * A stricter read-back: the adapter's model text, compared exactly,
   * spaces included (APL-06, APL-07). An edit lands only when `read()`
   * gives `expected`, and the field is back only when it gives what it gave
   * before the edit (APL-10).
   */
  exact?: { read: () => string; expected: string };
}

type EditableStrategy = Exclude<Strategy, 'setter'>;

const LINE_CHAIN: readonly EditableStrategy[] = ['insert-text', 'beforeinput', 'paste'];
/** Rich editors build paragraphs right from a paste (APL-08). */
const PARAGRAPH_CHAIN: readonly EditableStrategy[] = ['paste', 'insert-text', 'beforeinput'];
/** Typed, these can open a site's autocomplete (mentions, emoji, tags); pasted or replaced, they don't (APL-11). */
const AUTOCOMPLETE_TRIGGER = /[@:#]/;

/** The element a range boundary is in. */
function boundaryElement(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement;
}

/**
 * True when a range starts and ends in different elements: across bold, a
 * link or a paragraph end (APL-04).
 */
export function crossesFormatting(range: Range): boolean {
  if (range.collapsed) return false;
  return boundaryElement(range.startContainer) !== boundaryElement(range.endContainer);
}

/**
 * The order to try contenteditable strategies in, for this text over this
 * range. Several paragraphs go in as a paste (APL-08). One line follows the
 * editor's own order. Typing goes last when the text could open a site's
 * autocomplete (APL-11) or the range still crosses formatting after the
 * minimal edit (APL-04): a paste or a replacement event isn't typing, and
 * editors merge either into one run.
 */
export function chainFor(text: string, range: Range, options: ApplyOptions = {}): Strategy[] {
  if (text.trim().includes('\n')) return [...PARAGRAPH_CHAIN];
  const chain = (options.strategies ?? LINE_CHAIN).filter(
    (strategy): strategy is EditableStrategy => strategy !== 'setter',
  );
  if (AUTOCOMPLETE_TRIGGER.test(text) || crossesFormatting(range)) {
    const typed = chain.filter((strategy) => strategy === 'insert-text');
    return [...chain.filter((strategy) => strategy !== 'insert-text'), ...typed];
  }
  return chain;
}

// ---------------------------------------------------------------------------
// Anchors: where a span is, as counts of visible characters before and after it
// ---------------------------------------------------------------------------

export interface Anchor {
  /** Non-whitespace characters before the span. */
  head: number;
  /** Non-whitespace characters after it. */
  tail: number;
}

/** The text before and after `range` inside `host`. */
function textAround(host: HTMLElement, range: Range): { prefix: string; suffix: string } {
  const doc = host.ownerDocument;
  const pre = doc.createRange();
  pre.setStart(host, 0);
  pre.setEnd(range.startContainer, range.startOffset);
  const post = doc.createRange();
  post.setStart(range.endContainer, range.endOffset);
  post.setEnd(host, host.childNodes.length);
  return { prefix: rangeText(pre), suffix: rangeText(post) };
}

export function anchorOf(host: HTMLElement, range: Range): Anchor {
  const { prefix, suffix } = textAround(host, range);
  return { head: compact(prefix).length, tail: compact(suffix).length };
}

/**
 * The Range for an anchor, found again after the editor rebuilt its DOM. It
 * starts at the first character of the span and ends after its last one.
 */
export function rangeOf(host: HTMLElement, { head, tail }: Anchor): Range | null {
  // Every visible character's position, in document order.
  const chars: { node: Text; offset: number }[] = [];
  for (const node of visibleTextNodes(host)) {
    for (let offset = 0; offset < node.data.length; offset += 1) {
      if (!SPACE.test(node.data.charAt(offset))) chars.push({ node, offset });
    }
  }
  const end = chars.length - tail;
  if (head < 0 || tail < 0 || end < head) return null;
  const range = host.ownerDocument.createRange();
  range.selectNodeContents(host);
  if (end === head) {
    // An empty span sits right after the character before it.
    const before = chars[head - 1];
    const after = chars[head];
    if (before) range.setStart(before.node, before.offset + 1);
    else if (after) range.setStart(after.node, after.offset);
    range.collapse(true);
    return range;
  }
  const first = chars[head];
  const last = chars[end - 1];
  if (!first || !last) return null;
  range.setStart(first.node, first.offset);
  range.setEnd(last.node, last.offset + 1);
  return range;
}

/** The one place in `host` whose text is `needle`, ignoring whitespace. Null if it's missing or not unique. */
export function findSpan(host: HTMLElement, needle: string): Range | null {
  const haystack = compact(nodeText(host));
  const wanted = compact(needle);
  if (!wanted) return null;
  const at = haystack.indexOf(wanted);
  if (at < 0 || haystack.indexOf(wanted, at + 1) >= 0) return null;
  return rangeOf(host, { head: at, tail: haystack.length - at - wanted.length });
}

// ---------------------------------------------------------------------------
// Editing primitives
// ---------------------------------------------------------------------------

/** Wait until the editor has caught up: a task for `selectionchange`, then a frame. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      requestAnimationFrame(finish);
      // Background tabs don't run animation frames.
      setTimeout(finish, 50);
    }, 0);
  });
}

/**
 * Run an edit, then wait until the editor has caught up and stopped changing
 * the field. Some editors act on an event late, in a timer, without
 * cancelling it (TinyMCE handles a paste that way), so whether an attempt
 * did anything is read from the field afterwards, never from the event.
 * Watching starts before the edit, so a change made at once counts.
 */
async function editAndSettle(host: HTMLElement, edit: () => void): Promise<void> {
  let changed = false;
  const observer = new MutationObserver(() => {
    changed = true;
  });
  observer.observe(host, { subtree: true, childList: true, characterData: true });
  try {
    edit();
    let active = false;
    let quiet = 0;
    // An editor that changed something gets two quiet frames to finish; at most about half a second.
    for (let i = 0; i < 30; i += 1) {
      await settle();
      if (changed) {
        changed = false;
        active = true;
        quiet = 0;
      } else if ((quiet += 1) >= (active ? 2 : 1)) {
        break;
      }
    }
  } finally {
    observer.disconnect();
  }
}

function setNativeValue(el: TextControl, value: string): void {
  // The prototype's setter, so React's value tracker sees a change and fires onChange.
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Reflect.set(proto.prototype, 'value', value, el);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function selectRange(range: Range): void {
  const selection = range.startContainer.ownerDocument?.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Nib's own `execCommand` calls running now: the trusted events they fire are Nib's, not yours. */
let ownCommands = 0;

function execute(doc: Document, command: 'insertText' | 'undo', value?: string): boolean {
  ownCommands += 1;
  try {
    // Deprecated, but still the only way to make an edit that editors and
    // their undo stacks treat as typing.
    return doc.execCommand(command, false, value);
  } catch {
    return false;
  } finally {
    ownCommands -= 1;
  }
}

/**
 * APL-14: you used the field while Nib was still reading its edit back (an
 * undo or a key a moment after Replace or Accept). Only your own input
 * counts: a trusted `beforeinput` in the field that no `execCommand` of
 * Nib's fired. `landed` is read at that moment, before your input applies.
 */
interface YourInput {
  /** You changed the field during the attempt. */
  acted(): boolean;
  /** Nib's edit was in place when you did. */
  landedFirst(): boolean;
  stop(): void;
}

function watchYourInput(field: HTMLElement, landed: () => boolean): YourInput {
  let acted = false;
  let landedFirst = false;
  const doc = field.ownerDocument;
  const onInput = (event: Event) => {
    if (acted || !event.isTrusted || ownCommands > 0) return;
    if (!event.composedPath().includes(field)) return;
    acted = true;
    landedFirst = landed();
  };
  doc.addEventListener('beforeinput', onInput, true);
  return {
    acted: () => acted,
    landedFirst: () => landedFirst,
    stop: () => doc.removeEventListener('beforeinput', onInput, true),
  };
}

/** A synthetic paste of plain text. The browser does nothing with it; an editor may. */
function pasteText(target: HTMLElement, text: string): void {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  const event = new ClipboardEvent('paste', {
    clipboardData: data,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  target.dispatchEvent(event);
}

/**
 * A synthetic `beforeinput` of type `insertReplacementText`, as spell-check
 * replacements send. Editors that model their own document (Lexical, Slate,
 * Draft) handle it; the browser itself does nothing with it.
 */
function replaceText(target: HTMLElement, range: Range, text: string): void {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  const init: InputEventInit = {
    inputType: 'insertReplacementText',
    data: null,
    dataTransfer: data,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  if (typeof StaticRange === 'function') init.targetRanges = [new StaticRange(range)];
  target.dispatchEvent(new InputEvent('beforeinput', init));
}

/**
 * Undo the editor's last step: first as the editor's own `historyUndo`
 * (ProseMirror, Lexical and others handle it), else the browser's undo.
 */
async function undoStep(field: HTMLElement): Promise<void> {
  field.focus({ preventScroll: true });
  const event = new InputEvent('beforeinput', {
    inputType: 'historyUndo',
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  if (field.dispatchEvent(event)) execute(field.ownerDocument, 'undo');
  await settle();
}

/**
 * Put the field back after an edit that read back wrong: `back` says when it
 * is exactly as it was, and `value` is what a text control held (APL-10).
 */
async function restore(
  field: HTMLElement,
  back: () => boolean,
  strategy: Strategy,
  value: string,
): Promise<boolean> {
  if (back()) return true;
  if (strategy !== 'setter') {
    await undoStep(field);
    if (back()) return true;
  }
  // A text control's value is ours to set back.
  if (isTextControl(field)) {
    setNativeValue(field, value);
    await settle();
    return back();
  }
  return false;
}

/**
 * "The field is exactly as it was" and "the edit landed exactly", in the
 * field's compare form, and in the caller's exact form when it gives one.
 */
function fieldChecks(field: HTMLElement, options: ApplyOptions) {
  const before = currentText(field);
  const { exact } = options;
  const exactBefore = exact?.read();
  return {
    before,
    back: () => currentText(field) === before && (!exact || exact.read() === exactBefore),
    landed: (expected: string) =>
      currentText(field) === expected && (!exact || exact.read() === exact.expected),
  };
}

// ---------------------------------------------------------------------------
// Text controls: <textarea> and <input> (APL-02)
// ---------------------------------------------------------------------------

async function applyToTextControl(
  el: TextControl,
  start: number,
  end: number,
  raw: string,
  how: ApplyHow,
  options: ApplyOptions,
): Promise<ApplyResult> {
  const { before, back, landed } = fieldChecks(el, options);
  const body = prepareText(el, raw);
  const text = how === 'insert' ? `${separatorFor(el)}${body}` : body;
  const from = how === 'insert' ? end : start;
  const expected = before.slice(0, from) + text + before.slice(end);
  const caret = from + text.length;
  let rollbacks = 0;
  const you = watchYourInput(el, () => landed(expected));

  try {
    for (const strategy of ['insert-text', 'setter'] as const) {
      el.focus({ preventScroll: true });
      if (strategy === 'insert-text') {
        el.setSelectionRange(from, end);
        execute(el.ownerDocument, 'insertText', text);
      } else {
        // React-controlled and other fields that ignored the edit.
        setNativeValue(el, expected);
      }
      await settle();
      const edit = { field: el, strategy, text, before, after: expected };
      if (landed(expected)) {
        el.setSelectionRange(caret, caret);
        return { status: 'applied', edit, rollbacks };
      }
      // APL-14: what you did stands; nothing is tried again over it.
      if (you.acted()) {
        return you.landedFirst()
          ? { status: 'applied', edit, rollbacks }
          : { status: 'failed', rollbacks };
      }
      if (back()) continue;
      rollbacks += 1;
      if (!(await restore(el, back, strategy, before))) return { status: 'failed', rollbacks };
    }
    return { status: 'unsupported', rollbacks };
  } finally {
    you.stop();
  }
}

// ---------------------------------------------------------------------------
// Contenteditable (APL-03, APL-08)
// ---------------------------------------------------------------------------

function collapsedAfter(range: Range): Range {
  const after = range.cloneRange();
  after.collapse(false);
  return after;
}

async function applyToEditable(
  host: HTMLElement,
  locate: () => Range | null,
  raw: string,
  how: ApplyHow,
  options: ApplyOptions,
): Promise<ApplyResult> {
  const body = prepareText(host, raw);
  const text = how === 'insert' ? `${separatorFor(host)}${body}` : body;
  const first = locate();
  if (!first) return { status: 'unsupported', rollbacks: 0 };
  const chain = chainFor(body, how === 'insert' ? collapsedAfter(first) : first, options);
  const { before, back, landed } = fieldChecks(host, options);
  let rollbacks = 0;
  let expected = '';
  const you = watchYourInput(host, () => expected !== '' && landed(expected));

  try {
    for (const strategy of chain) {
      // Found afresh each time: an undone attempt may have rebuilt the editor's DOM.
      const found = locate();
      if (!found) break;
      const range = how === 'insert' ? collapsedAfter(found) : found.cloneRange();
      const { prefix, suffix } = textAround(host, range);
      expected = compact(prefix + text + suffix);

      host.focus({ preventScroll: true });
      selectRange(range);
      // Editors like ProseMirror read the selection on `selectionchange`.
      await settle();
      await editAndSettle(host, () => {
        if (strategy === 'paste') pasteText(host, text);
        else if (strategy === 'beforeinput') replaceText(host, range, text);
        else execute(host.ownerDocument, 'insertText', text);
      });
      if (landed(expected)) {
        const after = currentText(host);
        return {
          status: 'applied',
          edit: { field: host, strategy, text, before, after },
          rollbacks,
        };
      }
      // APL-14: what you did stands; nothing is tried again over it.
      if (you.acted()) {
        return you.landedFirst()
          ? {
              status: 'applied',
              edit: { field: host, strategy, text, before, after: expected },
              rollbacks,
            }
          : { status: 'failed', rollbacks };
      }
      if (back()) continue;
      rollbacks += 1;
      if (!(await restore(host, back, strategy, before))) return { status: 'failed', rollbacks };
    }
    return { status: 'unsupported', rollbacks };
  } finally {
    you.stop();
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Replace the target with `text`, or insert `text` below it. `locate` finds
 * a contenteditable target again before each attempt (APL-13); it returns
 * null when it can't.
 */
export async function applyRewrite(
  target: ApplyTarget,
  text: string,
  how: ApplyHow,
  locate: () => Range | null = () => (target.kind === 'range' ? target.range : null),
  options: ApplyOptions = {},
): Promise<ApplyResult> {
  if (target.kind === 'text') {
    return applyToTextControl(target.el, target.start, target.end, text, how, options);
  }
  return applyToEditable(target.host, locate, text, how, options);
}

/**
 * Undo Nib's edits, newest first, back to `original` (RWR-16). Each step is
 * verified; it stops at the first one that doesn't land on a known state.
 */
export async function undoEdits(
  field: HTMLElement,
  edits: readonly AppliedEdit[],
  original: string,
): Promise<boolean> {
  for (let i = edits.length - 1; i >= 0; i -= 1) {
    const now = currentText(field);
    // An editor may have merged two quick edits into one undo step.
    if (now === original) return true;
    const edit = edits[i];
    if (!edit || now !== edit.after) return false;
    if (edit.strategy === 'setter' && isTextControl(field)) {
      setNativeValue(field, edit.before);
      await settle();
    } else {
      await undoStep(field);
    }
    const after = currentText(field);
    if (after !== edit.before && after !== original) {
      return isTextControl(field)
        ? restore(field, () => field.value === edit.before, 'setter', edit.before)
        : false;
    }
  }
  return currentText(field) === original;
}

/** Select the target so a manual Ctrl+V replaces it, or goes below it (the clipboard fallback). */
export function selectTarget(target: ApplyTarget, how: ApplyHow): void {
  if (target.kind === 'text') {
    target.el.focus({ preventScroll: true });
    if (how === 'insert') target.el.setSelectionRange(target.end, target.end);
    else target.el.setSelectionRange(target.start, target.end);
    return;
  }
  const range = target.range.cloneRange();
  if (how === 'insert') range.collapse(false);
  target.host.focus({ preventScroll: true });
  selectRange(range);
}

// ---------------------------------------------------------------------------
// The browser's spellcheck (task 4.9): the one attribute Nib sets on an editor
// ---------------------------------------------------------------------------

function putBack(field: HTMLElement, value: string | null): void {
  if (value === null) field.removeAttribute('spellcheck');
  else field.setAttribute('spellcheck', value);
}

/**
 * Hide Chrome's own spelling underlines in a field Nib checks (an option,
 * off by default). Sets `spellcheck="false"` and reads it back. The function
 * returned puts back exactly what was there before: no attribute, "true" or
 * "". A field that says "false" already (the site's choice, FLD-17) is left
 * alone, and so is a value the site sets while Nib's is on: the site wins.
 * Null when nothing was changed.
 */
export function hideSpellcheck(field: HTMLElement): (() => void) | null {
  const before = field.getAttribute('spellcheck');
  if (before?.trim().toLowerCase() === 'false') return null;
  field.setAttribute('spellcheck', 'false');
  if (field.getAttribute('spellcheck') !== 'false' || field.spellcheck) {
    putBack(field, before);
    return null;
  }
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    if (field.getAttribute('spellcheck') === 'false') putBack(field, before);
  };
}
