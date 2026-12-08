// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { Change } from '../../../../src/content/adapters/adapter';
import { ContentEditableAdapter } from '../../../../src/content/adapters/contenteditable';
import { TextareaAdapter } from '../../../../src/content/adapters/textarea';
import { OBJECT_CHAR } from '../../../../src/core/normalize';
import { MAX_FIELD_CHARS_LIVE } from '../../../../src/shared/constants';
import { editable, nativeEditable, nativeTextarea, textarea } from '../../../helpers/fake-editing';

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
    expect(await adapter.replace(0, 1, 'T')).toEqual({ status: 'gone' });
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
