// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  APPLY_MESSAGES,
  type ApplySessionDeps,
  createApplySession,
} from '../../../src/content/apply-session';
import { extractScope } from '../../../src/content/scope';
import {
  editable,
  editing,
  nativeEditable,
  nativeTextarea,
  textarea,
} from '../../helpers/fake-editing';

function deps(copied = true) {
  return {
    copy: vi.fn<ApplySessionDeps['copy']>(() => Promise.resolve(copied)),
    toast: vi.fn<ApplySessionDeps['toast']>(),
    diag: vi.fn<ApplySessionDeps['diag']>(),
  };
}

function textareaSession(value: string, selection?: [number, number], copied = true) {
  const el = textarea(value);
  nativeTextarea(el);
  if (selection) el.setSelectionRange(...selection);
  const d = deps(copied);
  const session = createApplySession(extractScope({ el, kind: 'textarea' }), d);
  if (!session) throw new Error('no session');
  return { el, session, deps: d };
}

function select(node: Node, start: number, end: number): void {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
}

describe('createApplySession', () => {
  it('has nothing to apply to for page selections and the Scratchpad', () => {
    expect(createApplySession(extractScope(null), deps())).toBeNull();
  });

  it('replaces the whole field and records what it did, without text', async () => {
    const { el, session, deps: d } = textareaSession('we was late');
    expect(await session.apply('replace', 'We were late.', false)).toEqual({ ok: true });
    expect(el.value).toBe('We were late.');
    expect(d.diag).toHaveBeenCalledWith('apply.insert-text', { ok: true, chars: 13 });
  });

  it('RWR-16: a second Replace replaces the first rewrite; Back to original undoes both', async () => {
    const { el, session } = textareaSession('one two three', [4, 7]);
    await session.apply('replace', 'TWO', false);
    expect(el.value).toBe('one TWO three');
    await session.apply('replace', 'deux', false);
    expect(el.value).toBe('one deux three');
    expect(session.refresh().text).toBe('deux');
    expect(await session.backToOriginal()).toEqual({ ok: true });
    expect(el.value).toBe('one two three');
    // Back at the start: the next Replace works on the original words again.
    await session.apply('replace', '2', false);
    expect(el.value).toBe('one 2 three');
  });

  it('Back to original does nothing when Nib changed nothing', async () => {
    const { session } = textareaSession('abc');
    expect(await session.backToOriginal()).toEqual({ ok: true });
  });

  it('Insert below keeps the span on your own text', async () => {
    const { el, session } = textareaSession('mine');
    await session.apply('insert', 'theirs', false);
    expect(el.value).toBe('mine\n\ntheirs');
    await session.apply('replace', 'MINE', false);
    expect(el.value).toBe('MINE\n\ntheirs');
  });

  it('RWR-04: asks first when you edited the field, then re-anchors on "Replace anyway"', async () => {
    const { el, session } = textareaSession('keep this. fix me.', [11, 18]);
    el.value = 'NEW keep this. fix me.';
    expect(await session.apply('replace', 'Fixed.', false)).toBe('changed');
    expect(el.value).toBe('NEW keep this. fix me.');
    expect(await session.apply('replace', 'Fixed.', true)).toEqual({ ok: true });
    expect(el.value).toBe('NEW keep this. Fixed.');
  });

  it('APL-01: changes nothing when your words are gone or appear twice', async () => {
    const { el, session } = textareaSession('ab ab', [0, 2]);
    el.value = 'ab ab ab';
    expect(await session.apply('replace', 'X', true)).toEqual({
      ok: false,
      message: APPLY_MESSAGES.lost,
    });
    el.value = 'zz';
    expect(await session.apply('replace', 'X', true)).toEqual({
      ok: false,
      message: APPLY_MESSAGES.lost,
    });
    expect(el.value).toBe('zz');
  });

  it('RWR-04: "Replace anyway" on the whole field takes the field as it is now', async () => {
    const { el, session } = textareaSession('draft');
    el.value = 'draft, edited';
    expect(await session.apply('replace', 'Final.', true)).toEqual({ ok: true });
    expect(el.value).toBe('Final.');
  });

  it('RWR-04: "Run again" reads your text again', () => {
    const { el, session } = textareaSession('keep. fix me.', [6, 13]);
    expect(session.refresh().text).toBe('fix me.');
    el.value = 'more. keep. fix me.';
    expect(session.refresh().text).toBe('fix me.');
    // The selected words changed: read the field and its selection afresh.
    el.value = 'all new';
    el.setSelectionRange(0, 3);
    const scope = session.refresh();
    expect(scope.kind).toBe('selection');
    expect(scope.text).toBe('all');
  });

  it('RWR-15: refuses once the field is gone', async () => {
    const { el, session } = textareaSession('abc');
    el.remove();
    expect(await session.apply('replace', 'x', false)).toEqual({
      ok: false,
      message: APPLY_MESSAGES.gone,
    });
  });

  it('APL-03: falls back to the clipboard, selects your text and says to press Ctrl+V', async () => {
    const host = editable('<p>old words</p>');
    host.addEventListener('input', () => undefined);
    const d = deps();
    const session = createApplySession(extractScope({ el: host, kind: 'contenteditable' }), d);
    expect(await session?.apply('replace', 'new words', false)).toEqual({
      ok: false,
      message: APPLY_MESSAGES.copied,
    });
    expect(d.copy).toHaveBeenCalledWith('new words');
    expect(d.toast).toHaveBeenCalledWith(APPLY_MESSAGES.pasteToast, true);
    expect(document.getSelection()?.toString()).toBe('old words');
    expect(d.diag).toHaveBeenCalledWith('apply.clipboard', { ok: true });

    await session?.apply('insert', 'more', false);
    expect(d.copy).toHaveBeenLastCalledWith('\n\nmore');
  });

  it('says to use Copy when even the clipboard fails', async () => {
    const host = editable('<p>old</p>');
    const session = createApplySession(
      extractScope({ el: host, kind: 'contenteditable' }),
      deps(false),
    );
    expect(await session?.apply('replace', 'new', false)).toEqual({
      ok: false,
      message: APPLY_MESSAGES.notCopied,
    });
  });

  it('APL-10: an edit that cannot be undone shows an error toast and a diagnostics event', async () => {
    const host = editable('<p>old</p>');
    nativeEditable(host, (text) => text.toUpperCase());
    const real = editing.command;
    editing.command = (name, value) => (name === 'undo' ? false : real(name, value));
    const d = deps();
    const session = createApplySession(extractScope({ el: host, kind: 'contenteditable' }), d);
    expect(await session?.apply('replace', 'new', false)).toEqual({
      ok: false,
      message: APPLY_MESSAGES.failed,
    });
    expect(d.toast).toHaveBeenCalledWith(APPLY_MESSAGES.failed, false);
    expect(d.diag).toHaveBeenCalledWith('apply.rollback', { count: 1 });
    expect(d.diag).toHaveBeenCalledWith('apply.failed', { ok: false });
  });

  it('contenteditable selection: replaces it, finds the rewrite again, and goes back', async () => {
    const host = editable('<p>one two three</p>');
    nativeEditable(host);
    select(host.querySelector('p')?.firstChild as Text, 4, 7);
    const session = createApplySession(extractScope({ el: host, kind: 'contenteditable' }), deps());
    expect(await session?.apply('replace', 'TWO', false)).toEqual({ ok: true });
    expect(host.textContent).toBe('one TWO three');
    // The editor rebuilt its DOM: the anchor still finds the rewrite.
    host.replaceChildren(...editable('<div>one TWO three</div>').childNodes);
    expect(await session?.apply('replace', 'deux', false)).toEqual({ ok: true });
    expect(host.textContent).toBe('one deux three');
    expect(session?.refresh().text).toBe('deux');
  });

  it('contenteditable: Insert below, then "Replace anyway" after an edit, then Run again', async () => {
    const host = editable('<p>alpha</p><p>beta</p>');
    nativeEditable(host);
    select(host.querySelector('p')?.firstChild as Text, 0, 5);
    const session = createApplySession(extractScope({ el: host, kind: 'contenteditable' }), deps());
    expect(await session?.apply('insert', 'ALPHA', false)).toEqual({ ok: true });
    host.append(...editable('<p>gamma</p>').childNodes);
    expect(await session?.apply('replace', 'A', false)).toBe('changed');
    expect(await session?.apply('replace', 'A', true)).toEqual({ ok: true });
    expect(session?.refresh().text).toBe('A');
    // The words are gone: Run again reads the field afresh (no selection: the whole field).
    host.replaceChildren(...editable('<p>fresh</p>').childNodes);
    document.getSelection()?.removeAllRanges();
    const scope = session?.refresh();
    expect(scope?.kind).toBe('field');
    expect(scope?.text).toBe('fresh');
  });

  it('RWR-04: Back to original refuses after you edited the rewrite', async () => {
    const { el, session } = textareaSession('abc');
    await session.apply('replace', 'xyz', false);
    el.value = 'xyz!';
    expect(await session.backToOriginal()).toEqual({
      ok: false,
      message: APPLY_MESSAGES.undoChanged,
    });
  });

  it('RWR-16: says to press Ctrl+Z when going back fails', async () => {
    const host = editable('<p>abc</p>');
    nativeEditable(host);
    const d = deps();
    const session = createApplySession(extractScope({ el: host, kind: 'contenteditable' }), d);
    await session?.apply('replace', 'xyz', false);
    editing.command = () => false;
    expect(await session?.backToOriginal()).toEqual({
      ok: false,
      message: APPLY_MESSAGES.undoFailed,
    });
    expect(d.toast).toHaveBeenCalledWith(APPLY_MESSAGES.undoFailed, false);
  });
});
