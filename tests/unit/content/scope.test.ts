// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutProbe } from '../../../src/content/fields/eligibility';
import {
  HIDDEN_RECHECK_MS,
  createFieldWatcher,
  fieldFor,
} from '../../../src/content/fields/watcher';
import { type Field, extractScope, fieldText, wholeFieldRange } from '../../../src/content/scope';
import {
  hasRichFormatting,
  nodeText,
  normalizeForCompare,
  rangeText,
} from '../../../src/content/text';
import { MAX_REWRITE_CHARS } from '../../../src/shared/constants';

const visible: LayoutProbe = {
  rect: () => ({ width: 300, height: 40 }),
  style: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
};

function html(markup: string): HTMLElement {
  const host = document.createElement('div');
  host.setAttribute('contenteditable', 'true');
  // Test markup only (not model output): built with DOMParser, never innerHTML.
  const parsed = new DOMParser().parseFromString(`<body>${markup}</body>`, 'text/html');
  host.append(...Array.from(parsed.body.childNodes));
  document.body.append(host);
  return host;
}

function select(node: Node, start: number, endNode: Node = node, end = start): void {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(endNode, end);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

beforeEach(() => {
  document.body.replaceChildren();
  document.getSelection()?.removeAllRanges();
});

describe('text from the DOM', () => {
  it('blocks and <br> become line breaks; nbsp becomes a space', () => {
    const host = html('<div>Hello&nbsp;there</div><div><br></div><div>Second <b>line</b></div>');
    expect(nodeText(host)).toBe('Hello there\n\nSecond line');
  });

  it('paragraphs and headings get a blank line between them', () => {
    expect(nodeText(html('<h1>Title</h1><p>One</p><p>Two</p>'))).toBe('Title\n\nOne\n\nTwo');
  });

  it('hidden and aria-hidden parts, scripts and styles are skipped', () => {
    const host = html(
      'Visible<span hidden>secret</span><span aria-hidden="true">ghost</span><style>p{}</style> end',
    );
    expect(nodeText(host)).toBe('Visible end');
  });

  it('RWR-11: bold, links and lists count as rich formatting; plain text does not', () => {
    const rich = html('Plain <a href="https://x.test">link</a>');
    const plain = html('Just <span>text</span>');
    const range = (el: HTMLElement) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return r;
    };
    expect(hasRichFormatting(range(rich))).toBe(true);
    expect(hasRichFormatting(range(plain))).toBe(false);
    expect(hasRichFormatting(range(html('<ul><li>a</li></ul>')))).toBe(true);
    expect(rangeText(range(rich))).toBe('Plain link');
  });

  it('normalizeForCompare ignores whitespace differences only', () => {
    expect(normalizeForCompare(' a\u00a0 b\n\nc\u200b ')).toBe('a b c');
    expect(normalizeForCompare('a b')).not.toBe(normalizeForCompare('a c'));
  });
});

describe('rewrite scope (RWR-01)', () => {
  it('RWR-01: a selection inside a textarea is the scope, with its offsets', () => {
    const area = document.createElement('textarea');
    area.value = 'Hello wrld, how are you?';
    document.body.append(area);
    area.setSelectionRange(6, 10);
    const scope = extractScope({ el: area, kind: 'textarea' });
    expect(scope).toMatchObject({
      kind: 'selection',
      text: 'wrld',
      fieldText: 'Hello wrld, how are you?',
    });
    expect(scope.target).toMatchObject({ kind: 'text', start: 6, end: 10 });
  });

  it('RWR-01: no selection in a textarea means the whole field', () => {
    const area = document.createElement('textarea');
    area.value = 'Whole message here';
    document.body.append(area);
    area.setSelectionRange(3, 3);
    const scope = extractScope({ el: area, kind: 'textarea' });
    expect(scope).toMatchObject({ kind: 'field', text: 'Whole message here' });
    expect(scope.target).toMatchObject({ start: 0, end: 18 });
  });

  it('RWR-01: a selection inside a contenteditable is the scope', () => {
    const host = html('<p>First paragraph</p><p>Second one</p>');
    const text = host.querySelector('p')?.firstChild as Text;
    select(text, 0, text, 5);
    const scope = extractScope({ el: host, kind: 'contenteditable' });
    expect(scope).toMatchObject({ kind: 'selection', text: 'First' });
    expect(scope.target?.kind).toBe('range');
  });

  it('RWR-01, TXT-13: no selection means the whole field minus a Gmail quote and signature', () => {
    const host = html(
      '<div>Thanks for the update.</div><div><br></div><div class="gmail_signature">Asha</div><div class="gmail_quote">On Mon, Bob wrote: old text</div>',
    );
    const scope = extractScope({ el: host, kind: 'contenteditable' });
    expect(scope.kind).toBe('field');
    expect(scope.text.trim()).toBe('Thanks for the update.');
    expect(scope.text).not.toContain('Asha');
    expect(scope.text).not.toContain('old text');
    expect(scope.fieldText).toContain('old text');
  });

  it('TXT-13: Outlook reply history after #appendonsend is excluded', () => {
    const host = html(
      '<div>See you then.</div><div id="appendonsend"></div><hr><div id="divRplyFwdMsg">From: Bob</div><div>Earlier message</div>',
    );
    const range = wholeFieldRange(host);
    expect(rangeText(range)).toBe('See you then.');
  });

  it('RWR-01, USR-08: a selection outside any field is Copy only', () => {
    const para = document.createElement('p');
    para.textContent = 'Some article text on the page';
    document.body.append(para);
    select(para.firstChild as Text, 0, para.firstChild as Text, 12);
    const scope = extractScope(null);
    expect(scope).toMatchObject({ kind: 'page', text: 'Some article', target: null, field: null });
  });

  it('USR-08: a selection that crosses the field edge is Copy only', () => {
    const before = document.createElement('p');
    before.textContent = 'Outside';
    document.body.append(before);
    const host = html('<div>Inside text</div>');
    select(before.firstChild as Text, 0, host.querySelector('div')?.firstChild as Text, 6);
    const scope = extractScope({ el: host, kind: 'contenteditable' });
    expect(scope.kind).toBe('page');
    expect(scope.target).toBeNull();
  });

  it('RWR-14: no field and no selection opens the Scratchpad', () => {
    expect(extractScope(null)).toMatchObject({ kind: 'scratchpad', text: '', target: null });
  });

  it('RWR-10: text over the limit is flagged, never truncated', () => {
    const area = document.createElement('textarea');
    area.value = 'x'.repeat(MAX_REWRITE_CHARS + 1);
    document.body.append(area);
    const scope = extractScope({ el: area, kind: 'textarea' });
    expect(scope.tooLong).toBe(true);
    expect(scope.text.length).toBe(MAX_REWRITE_CHARS + 1);
    area.value = 'x'.repeat(MAX_REWRITE_CHARS);
    expect(extractScope({ el: area, kind: 'textarea' }).tooLong).toBe(false);
  });

  it('fieldText reads inputs and contenteditables', () => {
    const input = document.createElement('input');
    input.value = 'one line';
    expect(fieldText({ el: input, kind: 'input' })).toBe('one line');
    expect(fieldText({ el: html('<div>a</div><div>b</div>'), kind: 'contenteditable' })).toBe(
      'a\nb',
    );
  });
});

describe('field watcher', () => {
  it('FLD-12: fields added later are found on focus by one delegated listener', () => {
    const controller = new AbortController();
    const focused: Field[] = [];
    const watcher = createFieldWatcher({
      probe: visible,
      signal: controller.signal,
      onFocus: (f) => focused.push(f),
    });
    expect(watcher.current()).toBeNull();
    const area = document.createElement('textarea');
    document.body.append(area);
    area.focus();
    expect(watcher.current()?.el).toBe(area);
    expect(focused.map((f) => f.kind)).toEqual(['textarea']);
    controller.abort();
  });

  it('PRV-02: focusing a password field gives no field', () => {
    const controller = new AbortController();
    const watcher = createFieldWatcher({ probe: visible, signal: controller.signal });
    const password = document.createElement('input');
    password.type = 'password';
    document.body.append(password);
    password.focus();
    expect(watcher.current()).toBeNull();
    expect(watcher.resolve()).toBeNull();
    controller.abort();
  });

  it('remembers the last field after focus moves to Nib, and forgets removed fields', () => {
    const controller = new AbortController();
    const blurred: Field[] = [];
    const watcher = createFieldWatcher({
      probe: visible,
      signal: controller.signal,
      onBlur: (f) => blurred.push(f),
    });
    const area = document.createElement('textarea');
    const button = document.createElement('button');
    document.body.append(area, button);
    area.focus();
    button.focus();
    expect(watcher.current()).toBeNull();
    expect(blurred).toHaveLength(1);
    expect(watcher.last()?.el).toBe(area);
    expect(watcher.resolve()?.el).toBe(area);
    area.remove();
    expect(watcher.last()).toBeNull();
    expect(watcher.resolve()).toBeNull();
    controller.abort();
  });

  it('resolve() finds the focused field even when Nib started after the focus (activeTab)', () => {
    const area = document.createElement('textarea');
    document.body.append(area);
    area.focus();
    const controller = new AbortController();
    const watcher = createFieldWatcher({ probe: visible, signal: controller.signal });
    expect(watcher.resolve()?.el).toBe(area);
    watcher.forget();
    expect(watcher.last()).toBeNull();
    controller.abort();
  });

  it('FLD-07: a field focused while hidden (an opening animation) is taken once it shows', () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    let opacity = '0';
    const fading: LayoutProbe = {
      rect: () => ({ width: 300, height: 40 }),
      style: () => ({ display: 'block', visibility: 'visible', opacity }),
    };
    const focused: Field[] = [];
    const watcher = createFieldWatcher({
      probe: fading,
      signal: controller.signal,
      onFocus: (f) => focused.push(f),
    });
    const area = document.createElement('textarea');
    const other = document.createElement('textarea');
    document.body.append(area, other);

    area.focus();
    expect(watcher.current()).toBeNull();
    // Another transition ends while it is still transparent: nothing yet.
    document.dispatchEvent(new Event('transitionend'));
    expect(focused).toEqual([]);
    opacity = '1';
    document.dispatchEvent(new Event('animationend'));
    expect(watcher.current()?.el).toBe(area);
    expect(focused).toHaveLength(1);

    // Without any transition event, a timer looks again.
    opacity = '0';
    other.focus();
    opacity = '1';
    vi.advanceTimersByTime(HIDDEN_RECHECK_MS[0]);
    expect(watcher.current()?.el).toBe(other);

    // Focus moved on before it showed: it is not taken.
    opacity = '0';
    area.focus();
    other.focus();
    opacity = '1';
    vi.advanceTimersByTime(HIDDEN_RECHECK_MS[1]);
    expect(focused.map((f) => f.el)).toEqual([area, other, other]);
    controller.abort();
    vi.useRealTimers();
  });

  it('FLD-22: focus moving between two fields inside one shadow root is seen', () => {
    const controller = new AbortController();
    const focused: Field[] = [];
    const blurred: Field[] = [];
    const watcher = createFieldWatcher({
      probe: visible,
      signal: controller.signal,
      onFocus: (f) => focused.push(f),
      onBlur: (f) => blurred.push(f),
    });
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    const editor = document.createElement('div');
    editor.contentEditable = 'true';
    const area = document.createElement('textarea');
    root.append(editor, area);

    // Focus enters the root from outside: the event reaches the document once.
    editor.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(watcher.current()?.el).toBe(editor);
    expect(focused).toHaveLength(1);
    // Inside the same root, Chrome stops the events at the root: they never reach the document.
    editor.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, composed: false, relatedTarget: area }),
    );
    area.dispatchEvent(
      new FocusEvent('focusin', { bubbles: true, composed: false, relatedTarget: editor }),
    );
    expect(blurred.map((f) => f.el)).toEqual([editor]);
    expect(watcher.current()?.el).toBe(area);
    expect(focused.map((f) => f.el)).toEqual([editor, area]);
    controller.abort();
    // Aborting removes the root's listeners too.
    editor.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: false }));
    expect(focused).toHaveLength(2);
  });

  it('stops listening when aborted', () => {
    const controller = new AbortController();
    const watcher = createFieldWatcher({ probe: visible, signal: controller.signal });
    controller.abort();
    const area = document.createElement('textarea');
    document.body.append(area);
    area.focus();
    expect(watcher.current()).toBeNull();
  });

  it('fieldFor returns null for non-editable targets', () => {
    expect(fieldFor(document.body, visible)).toBeNull();
  });
});
