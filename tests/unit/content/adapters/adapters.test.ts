// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { Change } from '../../../../src/content/adapters/adapter';
import { ContentEditableAdapter } from '../../../../src/content/adapters/contenteditable';
import { TextareaAdapter } from '../../../../src/content/adapters/textarea';
import { OBJECT_CHAR } from '../../../../src/core/normalize';
import { MAX_FIELD_CHARS_LIVE } from '../../../../src/shared/constants';
import {
  calls,
  editable,
  editing,
  nativeEditable,
  nativeTextarea,
  textarea,
} from '../../../helpers/fake-editing';

/**
 * Adapters with a fake editing engine (happy-dom has no layout and no
 * `execCommand`). Layout (`rangeRects`) and real editors are covered by
 * tests/e2e/adapters.spec.ts.
 */

const options = { mirrorHost: () => document.body };
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function recorder() {
  const changes: Change[] = [];
  return { changes, listener: (change: Change) => changes.push(change) };
}

describe('TextareaAdapter', () => {
  it('reads the value as DOM text and model text, and keeps it until a change', () => {
    const el = textarea('a\u00a0b\u200bc');
    const adapter = new TextareaAdapter(el, options);
    const first = adapter.getText();
    expect(first).toMatchObject({ dom: 'a\u00a0b\u200bc', text: 'a bc', blockBreaks: [] });
    expect(adapter.getText()).toBe(first);
    expect(adapter.kind).toBe('textarea');
    const input = document.createElement('input');
    document.body.append(input);
    expect(new TextareaAdapter(input, options).kind).toBe('input');
  });

  it('an input event bumps the version and notifies once per batch', async () => {
    const el = textarea('one');
    const adapter = new TextareaAdapter(el, options);
    const { changes, listener } = recorder();
    adapter.onChange(listener);
    const before = adapter.getText().version;
    el.value = 'one two';
    el.dispatchEvent(new Event('input'));
    el.dispatchEvent(new Event('input'));
    expect(adapter.getText()).toMatchObject({ text: 'one two', version: before + 2 });
    await tick();
    expect(changes).toEqual([{ version: before + 2, composing: false }]);
  });

  it('a value set from script, with no event, is noticed at the next read', () => {
    const el = textarea('old');
    const adapter = new TextareaAdapter(el, options);
    const { version } = adapter.getText();
    el.value = 'new';
    expect(adapter.getText()).toMatchObject({ text: 'new', version: version + 1 });
  });

  it('reports IME composition, and a change when it ends', async () => {
    const el = textarea('');
    const adapter = new TextareaAdapter(el, options);
    const { changes, listener } = recorder();
    adapter.onChange(listener);
    el.dispatchEvent(new Event('compositionstart'));
    el.dispatchEvent(new Event('input'));
    await tick();
    el.dispatchEvent(new Event('compositionend'));
    await tick();
    expect(changes.map((c) => c.composing)).toEqual([true, false]);
  });

  it('gives the selection in model offsets while the field has focus', () => {
    const el = textarea('a\u200bbc def');
    const adapter = new TextareaAdapter(el, options);
    expect(adapter.getSelection()).toBeNull();
    el.focus();
    el.setSelectionRange(2, 4);
    expect(adapter.getSelection()).toEqual({ start: 1, end: 3 });
  });

  it('replaces a model span through the Applier, after checking it still holds what was expected', async () => {
    const el = textarea('I has\u00a0a apple');
    nativeTextarea(el);
    const adapter = new TextareaAdapter(el, options);
    expect(await adapter.replace(2, 5, 'have', { expect: 'had' })).toEqual({ status: 'stale' });
    expect(el.value).toBe('I has\u00a0a apple');
    const result = await adapter.replace(2, 5, 'have', { expect: 'has' });
    expect(result.status).toBe('applied');
    // The nbsp after the span stays as it was.
    expect(el.value).toBe('I have\u00a0a apple');
  });

  it('APL-12: a field that became read-only is left alone', async () => {
    const el = textarea('teh end');
    nativeTextarea(el);
    const adapter = new TextareaAdapter(el, options);
    el.readOnly = true;
    expect(await adapter.replace(0, 3, 'the')).toEqual({ status: 'blocked', reason: 'read-only' });
    expect(el.value).toBe('teh end');
  });

  it('FLD-19: a field over 50,000 characters turns live checking off; a search box never has it', () => {
    const el = textarea('word '.repeat(MAX_FIELD_CHARS_LIVE / 5));
    const adapter = new TextareaAdapter(el, options);
    expect(adapter.liveCheck()).toEqual({ on: true });
    el.value += 'x';
    expect(adapter.liveCheck()).toEqual({ on: false, reason: 'too-long' });
    const search = new TextareaAdapter(textarea('q'), { ...options, liveCheck: false });
    expect(search.liveCheck()).toEqual({ on: false, reason: 'search' });
  });

  it('FLD-13: destroy stops everything and is final', async () => {
    const el = textarea('text');
    const adapter = new TextareaAdapter(el, options);
    const { changes, listener } = recorder();
    adapter.onChange(listener);
    const stop = adapter.onLayoutChange(() => undefined);
    expect(adapter.watching()).toBe(2);
    stop();
    expect(adapter.watching()).toBe(1);
    adapter.onLayoutChange(() => undefined);
    adapter.destroy();
    adapter.destroy();
    expect(adapter.destroyed).toBe(true);
    expect(adapter.signal.aborted).toBe(true);
    expect(adapter.watching()).toBe(0);
    el.dispatchEvent(new Event('input'));
    await tick();
    expect(changes).toEqual([]);
    expect(adapter.onChange(listener)()).toBeUndefined();
    expect(adapter.onLayoutChange(() => undefined)()).toBeUndefined();
    expect(adapter.getSelection()).toBeNull();
    expect(adapter.rangeRects(0, 1)).toEqual([]);
    expect(adapter.spanRects([{ start: 0, end: 1 }])).toEqual([[]]);
    expect(await adapter.replace(0, 1, 'T')).toEqual({ status: 'gone' });
  });

  it('measures several spans together (layout itself is covered in Chrome)', () => {
    const area = textarea('one two three');
    const adapter = new TextareaAdapter(area, options);
    expect(adapter.spanRects([])).toEqual([]);
    expect(
      adapter.spanRects([
        { start: 0, end: 3 },
        { start: 4, end: 7 },
      ]),
    ).toHaveLength(2);
    const rich = new ContentEditableAdapter(editable('<p>one two</p>'), options);
    expect(rich.spanRects([{ start: 0, end: 3 }])).toHaveLength(1);
  });

  it('layout listeners run in an animation frame after a resize or a scroll', async () => {
    const adapter = new TextareaAdapter(textarea('x'), options);
    const listener = vi.fn();
    adapter.onLayoutChange(listener);
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('resize'));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await tick();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('ContentEditableAdapter', () => {
  it('reads blocks, maps block breaks to model offsets, and keeps islands as one character', () => {
    const host = editable(
      '<p>a\u200bb</p><p>ping <span contenteditable="false">@sam</span> now</p>',
    );
    const adapter = new ContentEditableAdapter(host, options);
    const snapshot = adapter.getText();
    expect(snapshot.dom).toBe(`a\u200bb\nping ${OBJECT_CHAR} now`);
    expect(snapshot.text).toBe(`ab\nping ${OBJECT_CHAR} now`);
    expect(snapshot.blockBreaks).toEqual([2]);
    expect(adapter.kind).toBe('contenteditable');
  });

  it('a DOM change is seen at once by getText, and notified once', async () => {
    const host = editable('<p>one</p>');
    const adapter = new ContentEditableAdapter(host, options);
    const { changes, listener } = recorder();
    adapter.onChange(listener);
    const { version } = adapter.getText();
    (host.firstChild as HTMLElement).append(' two');
    // Before the observer has run: the pending record is taken.
    expect(adapter.getText()).toMatchObject({ text: 'one two', version: version + 1 });
    host.append(document.createElement('p'));
    host.dispatchEvent(new Event('input'));
    await tick();
    expect(changes).toHaveLength(1);
  });

  it('quirk options decide what is read', () => {
    const host = editable(
      '<p>Hi <span class="ghost">there friend</span></p><div class="sig">--</div>',
    );
    const adapter = new ContentEditableAdapter(host, {
      ...options,
      quirk: { name: 'test', matches: () => true, extract: { hidden: '.ghost', exclude: '.sig' } },
    });
    expect(adapter.quirk?.name).toBe('test');
    expect(adapter.getText().text).toBe('Hi');
  });

  it('gives the selection in model offsets while focused', () => {
    const host = editable('<p>one <b>two</b> three</p>');
    const adapter = new ContentEditableAdapter(host, options);
    host.focus();
    const range = document.createRange();
    const bold = host.querySelector('b')?.firstChild as Text;
    range.setStart(bold, 0);
    range.setEnd(bold, 3);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    expect(adapter.getSelection()).toEqual({ start: 4, end: 7 });
    // A selection outside the field is not the field's.
    const outside = document.createElement('p');
    outside.textContent = 'elsewhere';
    document.body.append(outside);
    range.selectNodeContents(outside);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    expect(adapter.getSelection()).toBeNull();
    document.getSelection()?.removeAllRanges();
    expect(adapter.getSelection()).toBeNull();
  });

  it('replaces a span inside formatting, leaving the rest of the DOM alone', async () => {
    const host = editable('<p>I ate <b>a apple</b> today</p>');
    nativeEditable(host);
    const adapter = new ContentEditableAdapter(host, options);
    const result = await adapter.replace(6, 7, 'an', { expect: 'a' });
    expect(result.status).toBe('applied');
    expect(host.textContent).toBe('I ate an apple today');
    expect(host.querySelector('b')?.textContent).toBe('an apple');
  });

  it('APL-13: the DOM is rebuilt between reading and applying: the range is found afresh', async () => {
    const host = editable('<p>teh cat</p>');
    nativeEditable(host);
    const adapter = new ContentEditableAdapter(host, options);
    adapter.getText();
    // Like Draft.js: same text, brand-new nodes.
    host.replaceChildren(...Array.from(host.childNodes, (node) => node.cloneNode(true)));
    const result = await adapter.replace(0, 3, 'the', { expect: 'teh' });
    expect(result.status).toBe('applied');
    expect(host.textContent).toBe('the cat');
  });

  it('APL-13: the text changed under the edit: nothing is applied', async () => {
    const host = editable('<p>teh cat</p>');
    nativeEditable(host);
    const adapter = new ContentEditableAdapter(host, options);
    expect(await adapter.replace(0, 3, 'the', { expect: 'tehh' })).toEqual({ status: 'stale' });
    expect(host.textContent).toBe('teh cat');
  });

  it('FLD-13: destroy disconnects the observer', async () => {
    const host = editable('<p>x</p>');
    const adapter = new ContentEditableAdapter(host, options);
    const { changes, listener } = recorder();
    adapter.onChange(listener);
    expect(adapter.watching()).toBe(2);
    adapter.destroy();
    expect(adapter.watching()).toBe(0);
    host.append('more');
    await tick();
    expect(changes).toEqual([]);
  });
});

describe('Applier v2 through an adapter (task 2.11)', () => {
  /** Records what each insertText puts in. */
  function typed(): string[] {
    const values: string[] = [];
    const real = editing.command;
    editing.command = (name, value) => {
      if (name === 'insertText' && value !== undefined) values.push(value);
      return real(name, value);
    };
    return values;
  }

  it('APL-04, APL-07: only the characters that change are edited; the rest stays as typed', async () => {
    const el = textarea('I ate a apple today. She said hi.');
    nativeTextarea(el);
    const values = typed();
    const adapter = new TextareaAdapter(el, options);
    const result = await adapter.replace(0, 20, 'I ate an apple today.');
    expect(result.status).toBe('applied');
    expect(values).toEqual(['n']);
    expect(el.value).toBe('I ate an apple today. She said hi.');
    // Punctuation and capital fixes keep the spaces around them exactly.
    await adapter.replace(22, 34, 'She said hi!');
    await adapter.replace(20, 25, '. she');
    expect(values).toEqual(['n', '!', 's']);
    expect(el.value).toBe('I ate an apple today. she said hi!');
  });

  it('APL-04: a fix inside bold keeps the bold, across a contenteditable', async () => {
    const host = editable('<p>I ate <b>a apple</b> today</p>');
    nativeEditable(host);
    const values = typed();
    const adapter = new ContentEditableAdapter(host, options);
    expect((await adapter.replace(0, 19, 'I ate an apple today')).status).toBe('applied');
    expect(values).toEqual(['n']);
    expect(host.querySelector('b')?.textContent).toBe('an apple');
    // A span outside the text is stale.
    expect(await adapter.replace(0, 21, 'x')).toEqual({ status: 'stale' });
    expect(await adapter.replace(3, 2, 'x')).toEqual({ status: 'stale' });
  });

  it('APL-06: deleting a repeated word takes one space with it, never leaving two', async () => {
    const el = textarea('and the the cat');
    nativeTextarea(el);
    const adapter = new TextareaAdapter(el, options);
    expect((await adapter.replace(4, 11, 'the', { expect: 'the the' })).status).toBe('applied');
    expect(el.value).toBe('and the cat');
    const host = editable('<p>and <i>the the</i> cat</p>');
    nativeEditable(host);
    const rich = new ContentEditableAdapter(host, options);
    expect((await rich.replace(4, 11, 'the')).status).toBe('applied');
    expect(rich.getText().text).toBe('and the cat');
  });

  it('APL-06: with tidySpaces off, the span is replaced as asked', async () => {
    const el = textarea('and the the cat');
    nativeTextarea(el);
    const adapter = new TextareaAdapter(el, options);
    await adapter.replace(4, 11, '', { tidySpaces: false });
    expect(el.value).toBe('and  cat');
  });

  it('APL-05: an edit that would change or remove a mention chip is refused; nothing changes', async () => {
    const host = editable('<p>ping <span contenteditable="false">@sam</span> about teh plan</p>');
    nativeEditable(host);
    const adapter = new ContentEditableAdapter(host, options);
    const text = adapter.getText().text;
    expect(text).toBe(`ping ${OBJECT_CHAR} about teh plan`);
    expect(await adapter.replace(0, 12, 'ping about')).toEqual({ status: 'island' });
    expect(calls).toEqual([]);
    expect(host.querySelector('span')?.textContent).toBe('@sam');
    // A fix next to it is fine, and the chip stays.
    const at = text.indexOf('teh');
    expect((await adapter.replace(at, at + 3, 'the')).status).toBe('applied');
    expect(adapter.getText().text).toBe(`ping ${OBJECT_CHAR} about the plan`);
    expect(host.querySelector('span')?.textContent).toBe('@sam');
  });

  it('TXT-09: a replacement that says what the span already says changes nothing', async () => {
    const el = textarea('fine');
    const adapter = new TextareaAdapter(el, options);
    const { version } = adapter.getText();
    expect(await adapter.replace(0, 4, 'fine')).toEqual({ status: 'unchanged' });
    expect(calls).toEqual([]);
    expect(el.value).toBe('fine');
    expect(adapter.getText().version).toBe(version);

    const host = editable('<p>fine <b>text</b></p>');
    const rich = new ContentEditableAdapter(host, options);
    expect(await rich.replace(0, 9, 'fine text')).toEqual({ status: 'unchanged' });
    expect(calls).toEqual([]);
    expect(host.querySelector('b')?.textContent).toBe('text');
  });

  it("the editor's quirk decides the strategy order", async () => {
    const host = editable('<p>teh cat</p>');
    nativeEditable(host);
    host.addEventListener('beforeinput', (event) => {
      if (event.inputType !== 'insertReplacementText') return;
      event.preventDefault();
      // happy-dom has no getTargetRanges(); the Applier selected the same range.
      const range = document.getSelection()?.getRangeAt(0);
      range?.deleteContents();
      range?.insertNode(document.createTextNode(event.dataTransfer?.getData('text/plain') ?? ''));
    });
    const quirk = {
      name: 'slate-like',
      matches: () => true,
      strategies: ['beforeinput', 'paste', 'insert-text'] as const,
    };
    const adapter = new ContentEditableAdapter(host, { ...options, quirk });
    const result = await adapter.replace(0, 3, 'the');
    expect(result.status === 'applied' && result.edit.strategy).toBe('beforeinput');
    expect(calls).toEqual([]);
    expect(host.textContent).toBe('the cat');
  });

  it('APL-10: an edit that only changes spaces, and reads back wrong, is undone too', async () => {
    // Deleting the no-break space leaves a trailing space the browser collapses:
    // the text can't come out as expected, and the whitespace-blind check can't see it.
    const host = editable('<p>a \u00a0</p>');
    nativeEditable(host);
    const adapter = new ContentEditableAdapter(host, options);
    expect(adapter.getText().text).toBe('a  ');
    const result = await adapter.replace(2, 3, '');
    expect(result).toEqual({ status: 'unsupported', rollbacks: 1 });
    expect(host.textContent).toBe('a \u00a0');
  });

  it('APL-10: an edit that reads back with a stray space in the model text is undone', async () => {
    const el = textarea('teh cat');
    // A field that adds a space to whatever is typed, and also to what the setter puts in.
    nativeTextarea(el, (text) => `${text} `);
    el.addEventListener('input', () => {
      if (el.value === 'the cat') el.value = 'the  cat';
    });
    const adapter = new TextareaAdapter(el, options);
    const result = await adapter.replace(0, 3, 'the');
    expect(result.status === 'applied').toBe(false);
    expect(el.value).toBe('teh cat');
  });
});
