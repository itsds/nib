import {
  type Anchor,
  type AppliedEdit,
  type ApplyHow,
  anchorOf,
  applyRewrite,
  compact,
  currentText,
  findSpan,
  isTextControl,
  prepareText,
  rangeOf,
  selectTarget,
  separatorFor,
  undoEdits,
} from './apply';
import {
  type ApplyTarget,
  type Scope,
  extractScope,
  scopeOfTarget,
  targetText,
  wholeFieldRange,
} from './scope';
import { rangeText } from './text';
import type { ContentDiagKind } from '../shared/log';
import type { ActionResult } from './ui/RewritePanel';

/**
 * What one open panel has done to its field (task 1.8): where its text is
 * now, what Nib changed, and how to go back (RWR-04, RWR-16). It finds the
 * text again by position, never by guessing, and changes the field only
 * through the Applier.
 */

export const APPLY_MESSAGES = {
  gone: 'The field is gone. Copy the rewrite instead.',
  lost: "Couldn't find your text any more. Select it and open Nib again.",
  copied: "Couldn't change the text here. The rewrite is copied: press Ctrl+V to paste it.",
  notCopied: "Couldn't change the text here. Use Copy, then paste it.",
  failed: "Couldn't apply the rewrite cleanly. Press Ctrl+Z to undo.",
  undoChanged: 'Your text changed after the rewrite. Use Ctrl+Z to undo.',
  undoFailed: "Couldn't go back automatically. Press Ctrl+Z to undo.",
  pasteToast: 'Press Ctrl+V to paste the rewrite.',
} as const;

export interface ApplySessionDeps {
  copy(text: string): Promise<boolean>;
  toast(text: string, ok: boolean): void;
  /** A diagnostics event: counts and lengths only, never text. */
  diag(kind: ContentDiagKind, meta?: { ok?: boolean; count?: number; chars?: number }): void;
}

export interface ApplySession {
  /** Resolves 'changed' when the field changed since the panel opened or since Nib's last edit (RWR-04). */
  apply(how: ApplyHow, text: string, force: boolean): Promise<ActionResult | 'changed'>;
  /** Undo every edit made from this panel (RWR-16). */
  backToOriginal(): Promise<ActionResult>;
  /** The source as it is now, for "Run again". */
  refresh(): Scope;
}

type Kind = 'selection' | 'field';

interface Span {
  text: string;
  /** Text controls: the span's start, and the characters after it. */
  start: number;
  tail: number;
  /** Contenteditable: the span as counts of visible characters. */
  anchor: Anchor | null;
}

interface State {
  kind: Kind;
  /** The field's text before Nib's first edit, as `currentText` reads it. */
  original: string;
  /** What it should read now. Anything else means you edited it. */
  expected: string;
  edits: AppliedEdit[];
  span: Span;
  first: Span;
  /** The Range the panel opened with, used while it still holds the span's text. */
  live: Range | null;
}

export function createApplySession(scope: Scope, deps: ApplySessionDeps): ApplySession | null {
  const found = scope.field;
  if (!found || !scope.target || (scope.kind !== 'selection' && scope.kind !== 'field')) {
    return null;
  }
  const field = found;
  const el = field.el;

  function spanFor(target: ApplyTarget, text: string): Span {
    if (target.kind === 'text') {
      return { text, start: target.start, tail: target.el.value.length - target.end, anchor: null };
    }
    return { text, start: 0, tail: 0, anchor: anchorOf(target.host, target.range) };
  }

  function stateFor(kind: Kind, target: ApplyTarget, text: string): State {
    const now = currentText(el);
    const span = spanFor(target, text);
    return {
      kind,
      original: now,
      expected: now,
      edits: [],
      span,
      first: { ...span, anchor: span.anchor && { ...span.anchor } },
      live: target.kind === 'range' ? target.range.cloneRange() : null,
    };
  }

  let state = stateFor(scope.kind, scope.target, scope.text);

  function liveRange(): Range | null {
    const { live } = state;
    if (!live || !el.contains(live.startContainer) || !el.contains(live.endContainer)) return null;
    return compact(rangeText(live)) === compact(state.span.text) ? live : null;
  }

  /** Where the span is, when the field reads as expected. */
  function current(): ApplyTarget | null {
    const { span } = state;
    if (isTextControl(el)) {
      const end = el.value.length - span.tail;
      return end >= span.start ? { kind: 'text', el, start: span.start, end } : null;
    }
    const range = liveRange() ?? (span.anchor ? rangeOf(el, span.anchor) : null);
    return range ? { kind: 'range', host: el, range } : null;
  }

  /** Where the span is after you edited the field: the whole field, or the one place with its text. */
  function reanchor(): ApplyTarget | null {
    if (state.kind === 'field') {
      return isTextControl(el)
        ? { kind: 'text', el, start: 0, end: el.value.length }
        : { kind: 'range', host: el, range: wholeFieldRange(el) };
    }
    const wanted = state.span.text;
    if (isTextControl(el)) {
      const at = el.value.indexOf(wanted);
      if (at < 0 || el.value.indexOf(wanted, at + 1) >= 0) return null;
      return { kind: 'text', el, start: at, end: at + wanted.length };
    }
    const range = findSpan(el, wanted);
    return range ? { kind: 'range', host: el, range } : null;
  }

  const locate = () => {
    const target = current();
    return target?.kind === 'range' ? target.range : null;
  };

  async function apply(
    how: ApplyHow,
    text: string,
    force: boolean,
  ): Promise<ActionResult | 'changed'> {
    if (!el.isConnected) return { ok: false, message: APPLY_MESSAGES.gone };
    let target: ApplyTarget | null;
    if (currentText(el) === state.expected) {
      target = current();
    } else if (!force) {
      return 'changed';
    } else {
      // "Replace anyway": start over from the field as it is now.
      target = reanchor();
      if (target) state = stateFor(state.kind, target, targetText(target));
    }
    if (!target) return { ok: false, message: APPLY_MESSAGES.lost };

    const result = await applyRewrite(target, text, how, locate);
    if (result.rollbacks > 0) deps.diag('apply.rollback', { count: result.rollbacks });

    if (result.status === 'applied') {
      const { edit } = result;
      state.edits.push(edit);
      state.expected = edit.after;
      state.live = null;
      const { span } = state;
      if (how === 'replace') {
        span.text = edit.text;
      } else if (span.anchor) {
        span.anchor.tail += compact(edit.text).length;
      } else {
        span.tail += edit.text.length;
      }
      deps.diag(`apply.${edit.strategy}`, { ok: true, chars: edit.text.length });
      return { ok: true };
    }

    if (result.status === 'unsupported') {
      // The last resort (APL-03): the field is as it was; you paste it yourself.
      const body = prepareText(el, text);
      const copied = await deps.copy(how === 'insert' ? `${separatorFor(el)}${body}` : body);
      deps.diag('apply.clipboard', { ok: copied });
      if (!copied) return { ok: false, message: APPLY_MESSAGES.notCopied };
      selectTarget(current() ?? target, how);
      deps.toast(APPLY_MESSAGES.pasteToast, true);
      return { ok: false, message: APPLY_MESSAGES.copied };
    }

    deps.diag('apply.failed', { ok: false });
    deps.toast(APPLY_MESSAGES.failed, false);
    return { ok: false, message: APPLY_MESSAGES.failed };
  }

  async function backToOriginal(): Promise<ActionResult> {
    if (state.edits.length === 0) return { ok: true };
    if (currentText(el) !== state.expected)
      return { ok: false, message: APPLY_MESSAGES.undoChanged };
    const ok = await undoEdits(el, state.edits, state.original);
    deps.diag('apply.undo', { ok, count: state.edits.length });
    if (!ok) {
      deps.toast(APPLY_MESSAGES.undoFailed, false);
      return { ok: false, message: APPLY_MESSAGES.undoFailed };
    }
    const { first } = state;
    state = {
      ...state,
      expected: state.original,
      edits: [],
      span: { ...first, anchor: first.anchor && { ...first.anchor } },
      live: null,
    };
    return { ok: true };
  }

  function refresh(): Scope {
    if (currentText(el) === state.expected) {
      const target = current();
      if (target) return scopeOfTarget(state.kind, field, target);
    }
    const target = reanchor();
    if (target) {
      state = stateFor(state.kind, target, targetText(target));
      return scopeOfTarget(state.kind, field, target);
    }
    // Your text is gone from where it was: read the field and selection afresh.
    const next = extractScope(field);
    if (next.target && (next.kind === 'selection' || next.kind === 'field')) {
      state = stateFor(next.kind, next.target, next.text);
    }
    return next;
  }

  return { apply, backToOriginal, refresh };
}
