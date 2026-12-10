import type { CSSProperties } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { wordDiff } from '../../core/diff';
import { type RewriteWarning, reviewRewrite } from '../../core/review';
import { MAX_REWRITE_CHARS, type OptionsSection } from '../../shared/constants';
import { ERROR_INFO } from '../../shared/errors';
import type { RewriteMode } from '../../shared/messages';
import { clipboardKeys } from '../../shared/platform';
import type { ConnectRewrite } from '../../shared/rewrite-client';
import type { ScopeKind } from '../scope';
import { type RunErrorCode, useRewrite } from './useRewrite';
import { trusted } from './events';
import { IssueList, type PanelIssues, liveCode } from './IssueList';
import { Recovery } from './Recovery';

/**
 * The Rewrite Panel (docs/PLAN.md section 3.4 and task 1.4). Everything the
 * model returns is rendered as Preact text nodes, never as HTML (PRV-05).
 * The same component runs in pages (inside Nib's Shadow DOM) and in the
 * popup's Scratchpad.
 */

/**
 * Where the panel's text comes from: a scope on the page (`scope.ts`), or
 * `clipboard`: on a canvas editor (Google Docs), where Nib reads nothing and
 * you paste what you copied into the panel's box (Phase 6d, CLP-01).
 */
export type PanelKind = ScopeKind | 'clipboard';

export interface PanelSource {
  kind: PanelKind;
  text: string;
  rich: boolean;
  tooLong: boolean;
  site: string | null;
}

export type ActionResult = { ok: true } | { ok: false; message: string };

export interface PanelActions {
  /** Replace the source. Resolves 'changed' if the field changed since the panel opened (RWR-04). */
  replace?: (text: string, force: boolean) => Promise<ActionResult | 'changed'>;
  insertBelow?: (text: string, force: boolean) => Promise<ActionResult | 'changed'>;
  /** Undo every Replace and Insert made from this panel (RWR-16). */
  backToOriginal?: () => Promise<ActionResult>;
  /** The source as it is now, for "Run again" after an edit (RWR-04). */
  refresh?: () => PanelSource;
  copy: (text: string) => Promise<boolean>;
  /**
   * After a successful Copy in the clipboard workflow (Phase 6d, CLP-06):
   * close the panel and go back to the document, which pastes it.
   */
  afterCopy?: () => void;
  /** Options, at the section that fixes an error when there is one (task 5.5). */
  openOptions: (section?: OptionsSection) => void;
  close: () => void;
}

export interface RewritePanelProps {
  source: PanelSource;
  actions: PanelActions;
  connect: ConnectRewrite;
  variant: 'page' | 'popup';
  style?: CSSProperties;
  /** The field's live suggestions and Fix all (task 3.9), where it is checked live. */
  issues?: PanelIssues;
  /**
   * No API key is saved (Phase 6c). Live checks may run on LanguageTool, but
   * rewrites always use Claude: the panel says so before you choose a mode (LTE-01).
   */
  keyMissing?: boolean;
}

export const MODE_LABELS: Record<RewriteMode, string> = {
  fix: 'Fix only',
  polish: 'Polish',
  professional: 'Professional',
  friendly: 'Friendly',
  concise: 'Concise',
  simplify: 'Simplify',
  custom: 'Custom…',
};
const MODES = Object.keys(MODE_LABELS) as RewriteMode[];

const SCOPE_LABELS: Record<PanelKind, string> = {
  selection: 'Selected text',
  field: 'Whole message',
  page: 'Selected text (copy only)',
  scratchpad: 'Scratchpad',
  clipboard: 'From your clipboard',
};

function errorText(code: RunErrorCode): string {
  if (code === 'CONNECTION_LOST') return 'Connection lost.';
  if (code === 'REFUSED') return "Couldn't rewrite this text.";
  return ERROR_INFO[code].message;
}

/** At most four values, then a count, so the chip stays short. */
function listOf(values: string[]): string {
  const shown = values.slice(0, 4).join(', ');
  return values.length > 4 ? `${shown} and ${values.length - 4} more` : shown;
}

function warningText(warning: RewriteWarning | { kind: 'formatting' }): string {
  switch (warning.kind) {
    case 'facts': {
      const parts: string[] = [];
      if (warning.missing.length) parts.push(`missing ${listOf(warning.missing)}`);
      if (warning.added.length) parts.push(`new ${listOf(warning.added)}`);
      return `Check the facts: ${parts.join('; ')}`;
    }
    case 'length':
      return warning.direction === 'short'
        ? 'Much shorter than your text'
        : 'Much longer than your text';
    case 'code':
      return 'A code block changed';
    case 'incomplete':
      return 'Incomplete: the answer was cut off';
    case 'formatting':
      return 'Formatting will be simplified';
  }
}

export function RewritePanel({
  source: initial,
  actions,
  connect,
  variant,
  style,
  issues,
  keyMissing = false,
}: RewritePanelProps) {
  const [source, setSource] = useState(initial);
  const [scratch, setScratch] = useState('');
  const [instruction, setInstruction] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [allowIncomplete, setAllowIncomplete] = useState(false);
  const [confirmChanged, setConfirmChanged] = useState<'replace' | 'insert' | null>(null);
  const [applied, setApplied] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);
  /** A paste brought no text: an image, nothing, or only spaces (CLP-04). */
  const [pasteEmpty, setPasteEmpty] = useState(false);
  const { state, start, cancel } = useRewrite(connect);
  const rootRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const scratchRef = useRef<HTMLTextAreaElement>(null);

  const isScratch = source.kind === 'scratchpad' || source.kind === 'clipboard';
  /**
   * Phase 6d: you paste in, Nib rewrites, **Copy** takes you back to paste it
   * out. The clipboard panel on canvas editors, and the in-page Scratchpad
   * for editors Nib doesn't know (CLP-18). The popup's Scratchpad stays as it is.
   */
  const clipboardFlow =
    source.kind === 'clipboard' || (source.kind === 'scratchpad' && variant === 'page');
  const keys = useMemo(() => clipboardKeys(), []);
  const text = isScratch ? scratch : source.text;
  const tooLong = isScratch ? scratch.length > MAX_REWRITE_CHARS : source.tooLong;
  // LTE-01: say that rewrites need a key, unless the Badge's summary above says so already.
  const keyNotice = keyMissing && !(issues && liveCode(issues.state) === 'NO_KEY');
  const canApply = Boolean(actions.replace) && source.kind !== 'page' && !isScratch;

  // Focus moves into the panel as soon as it opens, before the next key press
  // (keyboard use, OVL-15 style). A layout effect runs before paint.
  // Focus never falls out of the panel (task 5.4). A button you used can go
  // away or turn disabled (Retry, Cancel, Replace while it applies, Back to
  // original): focus then moves to the mode you chose, the first mode or
  // Close. Focus you move elsewhere on purpose is left alone.
  const keepFocusRef = useRef(false);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!keepFocusRef.current || !root) return;
    const inside = (root.getRootNode() as ShadowRoot | Document).activeElement;
    const lost =
      document.activeElement === document.body ||
      document.activeElement === null ||
      (inside instanceof HTMLButtonElement && inside.disabled);
    if (!lost) return;
    const target = [
      root.querySelector<HTMLButtonElement>('button.mode.active'),
      firstRef.current,
      closeRef.current,
    ].find((button) => button && !button.disabled);
    target?.focus();
  });
  useEffect(() => {
    // A click outside the panel lets focus go, even to nothing.
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && !event.composedPath().includes(root)) keepFocusRef.current = false;
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  // CLP-10: paste, copy, cut and typing in the panel stay in the panel, so a
  // canvas editor's own handlers don't paste or act a second time. The
  // panel's own handlers sit below the root, so they still run.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const stop = (event: Event) => event.stopPropagation();
    const types = ['paste', 'copy', 'cut', 'beforeinput', 'input'] as const;
    for (const type of types) root.addEventListener(type, stop);
    return () => {
      for (const type of types) root.removeEventListener(type, stop);
    };
  }, []);

  // With nothing to run (too long or empty, RWR-17) it goes to Close, so Esc
  // and Tab still work: focus is never left behind in the editor.
  useLayoutEffect(() => {
    const first = firstRef.current;
    if (isScratch) scratchRef.current?.focus();
    else if (first && !first.disabled) first.focus();
    else closeRef.current?.focus();
  }, [isScratch]);

  const review = useMemo(
    () =>
      state.phase === 'done'
        ? reviewRewrite({
            source: state.request.text,
            raw: state.raw,
            mode: state.request.mode,
            stopReason: state.stopReason,
          })
        : null,
    [state],
  );
  const empty = review !== null && review.text.trim() === '';
  const incomplete = review?.warnings.some((w) => w.kind === 'incomplete') ?? false;
  const result = review && !empty ? review.text : null;
  // CLP-14: pasting a cut-off rewrite over your selection would lose the rest of it.
  const copyBlocked = clipboardFlow && incomplete && !allowIncomplete;
  const running = state.phase === 'thinking' || state.phase === 'streaming';

  // The output isn't read aloud as it streams: a screen reader hears when it
  // is ready, then can read it (task 5.4).
  const ready = state.phase === 'done' && !empty;
  useEffect(() => {
    if (ready) setStatus({ text: 'Rewrite ready.', ok: true });
  }, [ready, state]);

  function run(mode: RewriteMode, overrides: { confirmOverBudget?: boolean; text?: string } = {}) {
    const input = overrides.text ?? text;
    if (!input.trim() || tooLong) return;
    if (mode === 'custom' && !instruction.trim()) {
      setCustomOpen(true);
      return;
    }
    setStatus(null);
    setShowRaw(false);
    setAllowIncomplete(false);
    setConfirmChanged(null);
    start({
      mode,
      text: input,
      site: source.site,
      ...(mode === 'custom' ? { instruction: instruction.trim() } : {}),
      ...(overrides.confirmOverBudget ? { confirmOverBudget: true } : {}),
    });
  }

  function retry(confirmOverBudget = false) {
    if (state.phase === 'idle') return;
    run(state.request.mode, { confirmOverBudget, text: state.request.text });
  }

  async function apply(kind: 'replace' | 'insert', force: boolean) {
    const action = kind === 'replace' ? actions.replace : actions.insertBelow;
    if (!action || !result) return;
    setBusy(true);
    setStatus(null);
    try {
      const outcome = await action(result, force);
      if (outcome === 'changed') {
        setConfirmChanged(kind);
        return;
      }
      setConfirmChanged(null);
      if (outcome.ok) {
        setApplied((n) => n + 1);
        setStatus({ text: kind === 'replace' ? 'Replaced.' : 'Inserted below.', ok: true });
      } else {
        setStatus({ text: outcome.message, ok: false });
      }
    } finally {
      setBusy(false);
    }
  }

  async function back() {
    if (!actions.backToOriginal) return;
    setBusy(true);
    try {
      const outcome = await actions.backToOriginal();
      if (outcome.ok) {
        setApplied(0);
        setStatus({ text: 'Back to the original.', ok: true });
      } else {
        setStatus({ text: outcome.message, ok: false });
      }
    } finally {
      setBusy(false);
    }
  }

  function runAgain() {
    const next = actions.refresh?.() ?? source;
    setSource(next);
    setConfirmChanged(null);
    if (state.phase !== 'idle') run(state.request.mode, { text: next.text });
  }

  async function copy() {
    const value = showRaw && review ? review.raw : result;
    if (!value) return;
    const ok = await actions.copy(value);
    // CLP-06: copied, so the panel closes and you paste it in your document.
    if (ok && actions.afterCopy) {
      actions.afterCopy();
      return;
    }
    setStatus(
      ok
        ? { text: 'Copied.', ok: true }
        : { text: "Couldn't copy. Select the text and copy it.", ok: false },
    );
  }

  /**
   * CLP-04: after the paste lands, an empty box means the clipboard had no
   * text. Only the box's own value is looked at, never the clipboard.
   */
  function onPaste() {
    setTimeout(() => {
      const box = scratchRef.current;
      if (box) setPasteEmpty(box.value.trim() === '');
    }, 0);
  }

  function onFocusIn() {
    keepFocusRef.current = true;
  }

  function onFocusOut(event: FocusEvent) {
    // Focus moved somewhere on purpose (within the panel, focusin sets it again).
    if (event.relatedTarget) keepFocusRef.current = false;
  }

  function onKeyDown(event: KeyboardEvent) {
    // Keys typed in the panel never reach the site's shortcuts (Gmail, Slack…).
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      actions.close();
    }
  }

  const warnings: (RewriteWarning | { kind: 'formatting' })[] = [
    ...(source.rich && canApply ? [{ kind: 'formatting' as const }] : []),
    ...(review?.warnings ?? []),
  ];

  const shown =
    showRaw && review
      ? review.raw
      : state.phase === 'done'
        ? (result ?? '')
        : 'raw' in state
          ? state.raw
          : '';

  return (
    <div
      ref={rootRef}
      class={`panel panel-${variant}`}
      role="dialog"
      aria-label="Nib rewrite"
      data-testid="nib-panel"
      data-phase={state.phase}
      data-scope={source.kind}
      style={style}
      onKeyDown={onKeyDown}
      onKeyUp={(e) => e.stopPropagation()}
      onKeyPress={(e) => e.stopPropagation()}
      onFocusIn={onFocusIn}
      onFocusOut={onFocusOut}
    >
      <header class="panel-header">
        <span class="brand" aria-hidden="true">
          N
        </span>
        <strong>Rewrite</strong>
        <span class="scope" data-testid="nib-scope">
          {SCOPE_LABELS[source.kind]}
        </span>
        <button
          ref={closeRef}
          type="button"
          class="icon"
          aria-label="Close"
          title="Close (Esc)"
          onClick={trusted(actions.close)}
        >
          ×
        </button>
      </header>

      {issues && (
        <IssueList
          {...issues}
          // One "Add your key" is enough: the rewrite error offers it already.
          recovery={state.phase !== 'error' || liveCode(issues.state) !== state.code}
        />
      )}

      {isScratch && (
        <label class="scratch">
          <span>Text to rewrite</span>
          <textarea
            ref={scratchRef}
            value={scratch}
            rows={5}
            placeholder={
              source.kind === 'clipboard'
                ? `Press ${keys.paste} to paste your text`
                : 'Paste or type text here'
            }
            onPaste={onPaste}
            onInput={(e) => {
              const value = e.currentTarget.value;
              setScratch(value);
              if (value.trim()) setPasteEmpty(false);
            }}
          />
        </label>
      )}

      {tooLong ? (
        <p class="message problem" role="alert" data-testid="nib-too-long">
          This text is {text.length.toLocaleString()} characters long.{' '}
          {clipboardFlow
            ? `Copy a part of up to ${MAX_REWRITE_CHARS.toLocaleString()} characters and paste it here.`
            : `Select a part of up to ${MAX_REWRITE_CHARS.toLocaleString()} characters and try again.`}
        </p>
      ) : (
        <div class="modes" role="group" aria-label="Rewrite mode">
          {MODES.map((mode, index) => (
            <button
              key={mode}
              type="button"
              {...(index === 0 ? { ref: firstRef } : {})}
              class={'request' in state && state.request.mode === mode ? 'mode active' : 'mode'}
              data-mode={mode}
              disabled={!text.trim()}
              // While a rewrite runs they stay focusable, so the one you
              // pressed keeps focus (task 5.4).
              aria-disabled={running ? 'true' : undefined}
              aria-pressed={'request' in state && state.request.mode === mode}
              onClick={trusted(() => {
                if (running) return;
                if (mode === 'custom') setCustomOpen(true);
                else run(mode);
              })}
            >
              {MODE_LABELS[mode]}
            </button>
          ))}
        </div>
      )}

      {customOpen && !tooLong && (
        <form
          class="custom"
          onSubmit={(e) => {
            e.preventDefault();
            if (!running) run('custom');
          }}
        >
          <label for="nib-instruction">Instruction</label>
          <input
            id="nib-instruction"
            value={instruction}
            maxLength={1_000}
            placeholder="e.g. Make it sound more confident"
            onInput={(e) => setInstruction(e.currentTarget.value)}
          />
          <button
            type="submit"
            disabled={!instruction.trim() || !text.trim()}
            aria-disabled={running ? 'true' : undefined}
          >
            Rewrite
          </button>
        </form>
      )}

      <div class="body">
        {state.phase === 'idle' && !tooLong && keyNotice && (
          <div class="message" role="status" data-testid="nib-needs-key">
            <p>Rewrites use Claude and need your API key. Live checks can work without one.</p>
            <button type="button" onClick={trusted(() => actions.openOptions('key'))}>
              Add your key
            </button>
          </div>
        )}
        {state.phase === 'idle' && !tooLong && !keyNotice && pasteEmpty && clipboardFlow && (
          <p class="message problem" role="alert" data-testid="nib-no-text">
            Your clipboard had no text. Copy your text in your document ({keys.copy}) first, then
            press {keys.paste} here.
          </p>
        )}
        {state.phase === 'idle' && !tooLong && !keyNotice && !(pasteEmpty && clipboardFlow) && (
          <p class="muted" {...(clipboardFlow ? { 'data-testid': 'nib-step' } : {})}>
            {clipboardFlow
              ? text.trim()
                ? 'Choose how to rewrite it.'
                : source.kind === 'clipboard'
                  ? `Copy your text in your document (${keys.copy}), then press ${keys.paste} here.`
                  : `Copy your text (${keys.copy}), then press ${keys.paste} here.`
              : isScratch
                ? 'Paste text, then choose a mode.'
                : 'Choose how to rewrite it.'}
          </p>
        )}
        {state.phase === 'thinking' && (
          <p class="thinking" data-testid="nib-thinking" aria-live="polite">
            Thinking…
          </p>
        )}
        {state.phase === 'cancelled' && (
          <p class="muted" role="status">
            Cancelled. Nothing was changed.
          </p>
        )}
        {state.phase === 'error' && (
          <div class="message problem" role="alert" data-testid="nib-error" data-code={state.code}>
            <p>{errorText(state.code)}</p>
            <Recovery
              code={state.code}
              canRetry
              canOverride={state.canOverride}
              openOptions={actions.openOptions}
              retry={() => retry()}
              override={() => retry(true)}
            />
          </div>
        )}
        {empty && (
          <div class="message problem" role="alert" data-testid="nib-error" data-code="EMPTY">
            <p>Couldn't rewrite this text.</p>
            <button type="button" onClick={trusted(() => retry())}>
              Retry
            </button>
          </div>
        )}
        {(state.phase === 'streaming' || (state.phase === 'done' && !empty)) && (
          <div
            class="output"
            data-testid="nib-output"
            aria-busy={state.phase === 'streaming'}
            aria-label="Rewritten text"
          >
            {showDiff && state.phase === 'done' && !showRaw
              ? wordDiff(state.request.text, shown).map((part, i) =>
                  part.type === 'same' ? (
                    <span key={i}>{part.text}</span>
                  ) : part.type === 'add' ? (
                    <ins key={i}>{part.text}</ins>
                  ) : (
                    <del key={i}>{part.text}</del>
                  ),
                )
              : shown}
          </div>
        )}
      </div>

      {clipboardFlow && state.phase === 'done' && result && (
        <p class="muted step" data-testid="nib-step">
          {copyBlocked
            ? 'The rewrite was cut off. Retry, or tick "Allow Copy anyway".'
            : source.kind === 'clipboard'
              ? `Press Copy, then ${keys.paste} in your document.`
              : `Press Copy, then ${keys.paste} where you want it.`}
        </p>
      )}

      {warnings.length > 0 && state.phase === 'done' && !empty && (
        <ul class="warnings" aria-label="Warnings">
          {warnings.map((warning, i) => (
            <li key={i} class="chip" data-testid="nib-warning" data-kind={warning.kind}>
              {warningText(warning)}
            </li>
          ))}
        </ul>
      )}

      {confirmChanged && (
        <div class="message problem" role="alert" data-testid="nib-changed">
          <p>Your text changed since you asked.</p>
          <div class="row">
            <button type="button" onClick={trusted(() => void apply(confirmChanged, true))}>
              {confirmChanged === 'replace' ? 'Replace anyway' : 'Insert anyway'}
            </button>
            <button type="button" class="secondary" onClick={trusted(runAgain)}>
              Run again
            </button>
          </div>
        </div>
      )}

      <footer class="actions">
        {running ? (
          <button type="button" class="secondary" onClick={trusted(cancel)}>
            Cancel
          </button>
        ) : (
          <>
            {canApply && (
              <>
                <button
                  type="button"
                  disabled={!result || busy || (incomplete && !allowIncomplete)}
                  onClick={trusted(() => void apply('replace', false))}
                >
                  Replace
                </button>
                <button
                  type="button"
                  class="secondary"
                  disabled={!result || busy || (incomplete && !allowIncomplete)}
                  onClick={trusted(() => void apply('insert', false))}
                >
                  Insert below
                </button>
              </>
            )}
            <button
              type="button"
              class={canApply ? 'secondary' : ''}
              disabled={!result || copyBlocked}
              onClick={trusted(() => void copy())}
            >
              Copy
            </button>
            {(state.phase === 'done' || state.phase === 'cancelled') && (
              <button type="button" class="secondary" onClick={trusted(() => retry())}>
                Retry
              </button>
            )}
            {applied > 0 && actions.backToOriginal && (
              <button
                type="button"
                class="secondary"
                disabled={busy}
                onClick={trusted(() => void back())}
              >
                Back to original
              </button>
            )}
          </>
        )}
      </footer>

      {state.phase === 'done' && !empty && (
        <div class="toggles">
          <label>
            <input
              type="checkbox"
              checked={showDiff}
              onChange={(e) => setShowDiff(e.currentTarget.checked)}
            />
            Show changes
          </label>
          {review?.cleaned && (
            <label>
              <input
                type="checkbox"
                checked={showRaw}
                onChange={(e) => setShowRaw(e.currentTarget.checked)}
              />
              Show raw
            </label>
          )}
          {incomplete && canApply && (
            <label>
              <input
                type="checkbox"
                checked={allowIncomplete}
                onChange={(e) => setAllowIncomplete(e.currentTarget.checked)}
              />
              Allow Replace anyway
            </label>
          )}
          {incomplete && clipboardFlow && (
            <label>
              <input
                type="checkbox"
                checked={allowIncomplete}
                onChange={(e) => setAllowIncomplete(e.currentTarget.checked)}
              />
              Allow Copy anyway
            </label>
          )}
        </div>
      )}

      <p
        class={status ? (status.ok ? 'status ok' : 'status problem') : 'status'}
        role="status"
        aria-live="polite"
        data-testid="nib-status"
      >
        {status?.text}
      </p>
    </div>
  );
}
