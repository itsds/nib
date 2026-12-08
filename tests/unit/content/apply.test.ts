// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  type AppliedEdit,
  anchorOf,
  applyRewrite,
  chainFor,
  compact,
  crossesFormatting,
  currentText,
  findSpan,
  hideSpellcheck,
  prepareText,
  rangeOf,
  selectTarget,
  separatorFor,
  undoEdits,
} from '../../../src/content/apply';
import { wholeFieldRange } from '../../../src/content/scope';
import { rangeText } from '../../../src/content/text';
import {
  calls,
  editable,
  editing,
  nativeEditable,
  nativeTextarea,
  textarea,
} from '../../helpers/fake-editing';

/**
 * The Applier's strategy chain with a fake editing engine: happy-dom has no
 * `execCommand`. The real editors are covered by tests/e2e/apply.spec.ts.
 */

describe('helpers', () => {
  it('compares contenteditable text without whitespace', () => {
    expect(compact(' a b\n\nc​ ')).toBe('abc');
    expect(currentText(editable('<p>a b</p><p>c</p>'))).toBe('abc');
    expect(currentText(textarea(' a  b '))).toBe(' a  b ');
  });

  it('APL-08: puts line breaks in textareas but not in single-line inputs', () => {
    const input = document.createElement('input');
    expect(prepareText(textarea(''), 'a\r\nb')).toBe('a\nb');
    expect(prepareText(input, 'a\n\nb\n')).toBe('a b');
    expect(separatorFor(input)).toBe(' ');
    expect(separatorFor(textarea(''))).toBe('\n\n');
  });
});

describe('anchors', () => {
  it('finds a span again by the visible characters around it', () => {
    const host = editable('<p>one <b>two</b></p><p>three</p>');
    const b = host.querySelector('b')?.firstChild as Text;
    const range = document.createRange();
    range.setStart(b, 0);
    range.setEnd(host.querySelectorAll('p')[1]?.firstChild as Text, 3);
    const anchor = anchorOf(host, range);
    expect(anchor).toEqual({ head: 3, tail: 2 });
    // The editor rebuilds its DOM: the anchor still finds the same text.
    host.replaceChildren(...editable('<div>one two</div><div>three</div>').childNodes);
    const found = rangeOf(host, anchor);
    expect(found && compact(rangeText(found))).toBe('twothr');
  });

  it('gives an empty span right after the character before it', () => {
    const host = editable('<p>ab</p><p>cd</p>');
    const after = rangeOf(host, { head: 2, tail: 2 });
    expect(after?.collapsed).toBe(true);
    expect(after?.startContainer.textContent).toBe('ab');
    expect(after?.startOffset).toBe(2);
    const start = rangeOf(host, { head: 0, tail: 4 });
    expect(start?.startContainer.textContent).toBe('ab');
    expect(start?.startOffset).toBe(0);
    expect(rangeOf(editable(''), { head: 0, tail: 0 })?.collapsed).toBe(true);
  });

  it('skips hidden text, as the text model does', () => {
    const host = editable('<p>a<span hidden>zz</span>b</p>');
    expect(rangeOf(host, { head: 1, tail: 0 })?.toString()).toBe('b');
  });

  it('returns null for anchors that no longer fit', () => {
    const host = editable('<p>abc</p>');
    expect(rangeOf(host, { head: 2, tail: 2 })).toBeNull();
    expect(rangeOf(host, { head: -1, tail: 0 })).toBeNull();
  });

  it('APL-01: re-anchors only on text found exactly once', () => {
    const host = editable('<p>the cat sat</p><p>the dog</p>');
    expect(findSpan(host, 'cat  sat')?.toString()).toBe('cat sat');
    expect(findSpan(host, 'the')).toBeNull();
    expect(findSpan(host, 'bird')).toBeNull();
    expect(findSpan(host, '  ')).toBeNull();
  });
});

describe('APL-02: textareas', () => {
  it('types the rewrite in with insertText and puts the caret after it', async () => {
    const el = textarea('hello wrld, bye');
    nativeTextarea(el);
    const result = await applyRewrite(
      { kind: 'text', el, start: 0, end: 11 },
      'Hello world,',
      'replace',
    );
    expect(result).toMatchObject({ status: 'applied', rollbacks: 0 });
    expect(result.status === 'applied' && result.edit.strategy).toBe('insert-text');
    expect(el.value).toBe('Hello world, bye');
    expect([el.selectionStart, el.selectionEnd]).toEqual([12, 12]);
    expect(document.activeElement).toBe(el);
  });

  it('falls back to the native value setter plus an input event when insertText is ignored', async () => {
    const el = textarea('we was');
    const seen: string[] = [];
    el.addEventListener('input', (event) => seen.push(event.type));
    const result = await applyRewrite({ kind: 'text', el, start: 0, end: 6 }, 'We were', 'replace');
    expect(result.status === 'applied' && result.edit.strategy).toBe('setter');
    expect(result.rollbacks).toBe(0);
    expect(el.value).toBe('We were');
    expect(seen).toEqual(['input']);
  });

  it('APL-08: Insert below adds a blank line and the rewrite after the span', async () => {
    const el = textarea('one. two.');
    nativeTextarea(el);
    const result = await applyRewrite({ kind: 'text', el, start: 0, end: 4 }, 'One.', 'insert');
    expect(el.value).toBe('one.\n\nOne. two.');
    expect(result.status === 'applied' && result.edit.text).toBe('\n\nOne.');
  });

  it('APL-10: undoes a mangled edit, then tries the setter; never leaves partial text', async () => {
    const el = textarea('abc');
    nativeTextarea(el, (text) => `${text}!`);
    // The site mangles setter edits too.
    el.addEventListener('input', (event) => {
      if (!(event instanceof InputEvent) && el.value === 'xyz') el.value = 'xyz?';
    });
    const result = await applyRewrite({ kind: 'text', el, start: 0, end: 3 }, 'xyz', 'replace');
    expect(result).toEqual({ status: 'unsupported', rollbacks: 2 });
    expect(el.value).toBe('abc');
    expect(calls).toContain('undo');
  });

  it('APL-10: reports a failure when the field cannot be put back', async () => {
    const el = textarea('abc');
    nativeTextarea(el, (text) => `${text}!`);
    el.addEventListener('input', () => {
      if (el.value !== 'xyz!') el.value = 'locked';
    });
    const result = await applyRewrite({ kind: 'text', el, start: 0, end: 3 }, 'xyz', 'replace');
    expect(result.status).toBe('failed');
  });
});

describe('APL-03: contenteditable', () => {
  it('types one paragraph in with insertText over the range', async () => {
    const host = editable('<p>i has a apple.</p><p>keep</p>');
    nativeEditable(host);
    const range = document.createRange();
    range.selectNodeContents(host.querySelector('p') as HTMLElement);
    const result = await applyRewrite(
      { kind: 'range', host, range },
      'I have an apple.',
      'replace',
    );
    expect(result.status === 'applied' && result.edit.strategy).toBe('insert-text');
    expect(host.textContent).toBe('I have an apple.keep');
    expect(result.status === 'applied' && result.edit.after).toBe('Ihaveanapple.keep');
  });

  it('APL-08: pastes several paragraphs when the editor handles paste', async () => {
    const host = editable('<p>old</p>');
    host.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text/plain') ?? '';
      event.preventDefault();
      host.replaceChildren(
        ...text.split(/\n+/).map((line) => {
          const p = document.createElement('p');
          p.textContent = line;
          return p;
        }),
      );
    });
    const result = await applyRewrite(
      { kind: 'range', host, range: wholeFieldRange(host) },
      'One.\n\nTwo.',
      'replace',
    );
    expect(result.status === 'applied' && result.edit.strategy).toBe('paste');
    expect(host.querySelectorAll('p')).toHaveLength(2);
    expect(calls).toEqual([]);
  });

  it('sends insertReplacementText to editors that model their own document', async () => {
    const host = editable('<p>old text</p>');
    let received: InputEvent | null = null;
    host.addEventListener('beforeinput', (event) => {
      if (event.inputType !== 'insertReplacementText') return;
      received = event;
      event.preventDefault();
      (host.firstChild as HTMLElement).textContent =
        event.dataTransfer?.getData('text/plain') ?? '';
    });
    const result = await applyRewrite(
      { kind: 'range', host, range: wholeFieldRange(host) },
      'new text',
      'replace',
    );
    expect(result.status === 'applied' && result.edit.strategy).toBe('beforeinput');
    expect(received).not.toBeNull();
    expect(host.textContent).toBe('new text');
  });

  it('APL-03: reports unsupported (for the clipboard fallback) when no strategy works', async () => {
    const host = editable('<p>old</p>');
    const result = await applyRewrite(
      { kind: 'range', host, range: wholeFieldRange(host) },
      'new',
      'replace',
    );
    expect(result).toEqual({ status: 'unsupported', rollbacks: 0 });
    expect(calls).toEqual(['insertText']);
  });

  it('APL-10: rolls a mangled edit back through the editor history, then tries the next strategy', async () => {
    const host = editable('<p>old</p>');
    nativeEditable(host, (text) => text.toUpperCase());
    const undone: string[] = [];
    host.addEventListener('beforeinput', (event) => undone.push(event.inputType));
    const result = await applyRewrite(
      { kind: 'range', host, range: wholeFieldRange(host) },
      'new',
      'replace',
    );
    expect(result).toEqual({ status: 'unsupported', rollbacks: 1 });
    expect(host.textContent).toBe('old');
    expect(undone).toContain('historyUndo');
  });

  it('APL-10: fails when a mangled edit cannot be undone', async () => {
    const host = editable('<p>old</p>');
    nativeEditable(host, (text) => text.toUpperCase());
    const real = editing.command;
    editing.command = (name, value) => (name === 'undo' ? false : real(name, value));
    const result = await applyRewrite(
      { kind: 'range', host, range: wholeFieldRange(host) },
      'new',
      'replace',
    );
    expect(result.status).toBe('failed');
  });

  it('stops when the target cannot be found again', async () => {
    const host = editable('<p>old</p>');
    const result = await applyRewrite(
      { kind: 'range', host, range: wholeFieldRange(host) },
      'new',
      'replace',
      () => null,
    );
    expect(result).toEqual({ status: 'unsupported', rollbacks: 0 });
  });

  it('Insert below goes after the range, as new paragraphs', async () => {
    const host = editable('<p>mine</p>');
    nativeEditable(host);
    const result = await applyRewrite(
      { kind: 'range', host, range: wholeFieldRange(host) },
      'theirs',
      'insert',
    );
    expect(result.status).toBe('applied');
    expect(compact(host.textContent ?? '')).toBe('minetheirs');
  });
});

describe('Applier v2: the strategy chain (task 2.11)', () => {
  function inside(host: HTMLElement, selector: string, start: number, end: number): Range {
    const node = host.querySelector(selector)?.firstChild as Text;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    return range;
  }

  it('APL-04: a range that starts and ends in different elements crosses formatting', () => {
    const host = editable('<p>I ate <b>a apple</b> today</p>');
    const bold = host.querySelector('b')?.firstChild as Text;
    const across = document.createRange();
    across.setStart(bold, 2);
    across.setEnd(host.querySelector('p')?.lastChild as Text, 3);
    expect(crossesFormatting(across)).toBe(true);
    expect(crossesFormatting(inside(host, 'b', 0, 1))).toBe(false);
    across.collapse(true);
    expect(crossesFormatting(across)).toBe(false);
  });

  it("APL-04, APL-11: one line follows the editor's order, typing last across formatting or for @ : #", () => {
    const host = editable('<p>I ate <b>a apple</b> today</p>');
    const plain = inside(host, 'b', 0, 1);
    expect(chainFor('an', plain)).toEqual(['insert-text', 'beforeinput', 'paste']);
    const quill = { strategies: ['insert-text', 'paste', 'beforeinput'] as const };
    expect(chainFor('an', plain, quill)).toEqual(['insert-text', 'paste', 'beforeinput']);
    for (const text of ['@sam', 'at 5:00', '#launch']) {
      expect(chainFor(text, plain, quill)).toEqual(['paste', 'beforeinput', 'insert-text']);
    }
    // Slate takes a replacement event best: it stays first.
    const slate = { strategies: ['beforeinput', 'paste', 'insert-text'] as const };
    expect(chainFor('@sam', plain, slate)).toEqual(['beforeinput', 'paste', 'insert-text']);
    const across = document.createRange();
    across.setStart(host.querySelector('b')?.firstChild as Text, 2);
    across.setEnd(host.querySelector('p')?.lastChild as Text, 3);
    expect(chainFor('pear to', across)).toEqual(['beforeinput', 'paste', 'insert-text']);
    // The setter is for text controls only.
    expect(chainFor('an', plain, { strategies: ['setter', 'insert-text'] })).toEqual([
      'insert-text',
    ]);
  });

  it("APL-08: several paragraphs always go in as a paste first, whatever the editor's order", () => {
    const host = editable('<p>x</p>');
    expect(
      chainFor('One.\n\nTwo.', inside(host, 'p', 0, 1), { strategies: ['beforeinput'] }),
    ).toEqual(['paste', 'insert-text', 'beforeinput']);
  });

  it('APL-11: text with @ goes in as a paste when the editor takes one, not typed', async () => {
    const host = editable('<p>ping sam</p>');
    nativeEditable(host);
    host.addEventListener('paste', (event) => {
      event.preventDefault();
      const selection = document.getSelection();
      const range = selection?.getRangeAt(0);
      range?.deleteContents();
      range?.insertNode(document.createTextNode(event.clipboardData?.getData('text/plain') ?? ''));
    });
    const result = await applyRewrite(
      { kind: 'range', host, range: inside(host, 'p', 5, 8) },
      '@sam',
      'replace',
    );
    expect(result.status === 'applied' && result.edit.strategy).toBe('paste');
    expect(host.textContent).toBe('ping @sam');
    expect(calls).toEqual([]);
  });

  it('APL-11: an editor that takes neither a replacement nor a paste still gets the text typed', async () => {
    const host = editable('<p>ping sam</p>');
    nativeEditable(host);
    const result = await applyRewrite(
      { kind: 'range', host, range: inside(host, 'p', 5, 8) },
      '@sam',
      'replace',
    );
    expect(result.status === 'applied' && result.edit.strategy).toBe('insert-text');
    expect(host.textContent).toBe('ping @sam');
  });

  it('an editor that handles a paste late, without cancelling it, is waited for: nothing goes in twice', async () => {
    const host = editable('<p>at 5 pm</p>');
    nativeEditable(host);
    host.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text/plain') ?? '';
      const range = document.getSelection()?.getRangeAt(0).cloneRange();
      // Like TinyMCE: a paste bin at once, the real insertion in a timer.
      const bin = document.createElement('div');
      bin.textContent = '%BIN%';
      host.append(bin);
      setTimeout(() => {
        bin.remove();
        range?.insertNode(document.createTextNode(text));
      }, 0);
    });
    const result = await applyRewrite(
      { kind: 'range', host, range: inside(host, 'p', 4, 4) },
      ':00',
      'replace',
    );
    expect(result.status === 'applied' && result.edit.strategy).toBe('paste');
    expect(host.textContent).toBe('at 5:00 pm');
    expect(calls).toEqual([]);
  });

  it('APL-10: a stricter read-back that fails undoes the edit and tries the next strategy', async () => {
    const el = textarea('teh cat');
    nativeTextarea(el);
    // A reader that disagrees the first time it is asked after the edit.
    let reads = 0;
    const read = () => {
      reads += 1;
      return reads === 2 ? 'mangled' : el.value;
    };
    const result = await applyRewrite(
      { kind: 'text', el, start: 0, end: 3 },
      'the',
      'replace',
      undefined,
      { exact: { read, expected: 'the cat' } },
    );
    expect(result).toMatchObject({ status: 'applied', rollbacks: 1, edit: { strategy: 'setter' } });
    expect(el.value).toBe('the cat');
  });

  it('APL-10: a contenteditable edit that only differs in spaces fails the stricter read-back', async () => {
    const host = editable('<p>teh cat</p>');
    // An editor that adds a space: the compact comparison can't see it.
    nativeEditable(host, (text) => `${text} `);
    const result = await applyRewrite(
      { kind: 'range', host, range: inside(host, 'p', 0, 3) },
      'the',
      'replace',
      undefined,
      { exact: { read: () => host.textContent ?? '', expected: 'the cat' } },
    );
    expect(result).toEqual({ status: 'unsupported', rollbacks: 1 });
    expect(host.textContent).toBe('teh cat');
  });
});

describe('RWR-16: undoEdits', () => {
  it('undoes Nib edits newest first, back to the original', async () => {
    const el = textarea('a');
    nativeTextarea(el);
    const first = await applyRewrite({ kind: 'text', el, start: 0, end: 1 }, 'b', 'replace');
    const second = await applyRewrite({ kind: 'text', el, start: 0, end: 1 }, 'c', 'replace');
    const edits = [first, second].map((r) => (r.status === 'applied' ? r.edit : null));
    expect(el.value).toBe('c');
    expect(await undoEdits(el, edits as AppliedEdit[], 'a')).toBe(true);
    expect(el.value).toBe('a');
  });

  it('puts setter edits back with the setter', async () => {
    const el = textarea('a');
    const result = await applyRewrite({ kind: 'text', el, start: 0, end: 1 }, 'b', 'replace');
    expect(result.status === 'applied' && result.edit.strategy).toBe('setter');
    expect(await undoEdits(el, [(result as { edit: AppliedEdit }).edit], 'a')).toBe(true);
    expect(el.value).toBe('a');
  });

  it('accepts an editor that merged two edits into one undo step', async () => {
    const host = editable('<p>a</p>');
    const edits: AppliedEdit[] = [
      { field: host, strategy: 'insert-text', text: 'b', before: 'a', after: 'b' },
      { field: host, strategy: 'insert-text', text: 'c', before: 'b', after: 'c' },
    ];
    host.replaceChildren(...editable('<p>c</p>').childNodes);
    editing.command = (name) => {
      if (name !== 'undo') return false;
      host.replaceChildren(...editable('<p>a</p>').childNodes);
      return true;
    };
    expect(await undoEdits(host, edits, 'a')).toBe(true);
  });

  it('refuses when the field is not what Nib left, or undo lands somewhere unknown', async () => {
    const host = editable('<p>x</p>');
    const edit: AppliedEdit = {
      field: host,
      strategy: 'paste',
      text: 'b',
      before: 'a',
      after: 'b',
    };
    expect(await undoEdits(host, [edit], 'a')).toBe(false);
    host.replaceChildren(...editable('<p>b</p>').childNodes);
    editing.command = (name) => {
      if (name === 'undo') host.replaceChildren(...editable('<p>zzz</p>').childNodes);
      return true;
    };
    expect(await undoEdits(host, [edit], 'a')).toBe(false);
  });
});

describe('selectTarget', () => {
  it('selects the span, or the point after it, for a manual paste', () => {
    const el = textarea('abc def');
    selectTarget({ kind: 'text', el, start: 0, end: 3 }, 'replace');
    expect([el.selectionStart, el.selectionEnd]).toEqual([0, 3]);
    selectTarget({ kind: 'text', el, start: 0, end: 3 }, 'insert');
    expect([el.selectionStart, el.selectionEnd]).toEqual([3, 3]);

    const host = editable('<p>abc</p>');
    selectTarget({ kind: 'range', host, range: wholeFieldRange(host) }, 'insert');
    expect(document.getSelection()?.isCollapsed).toBe(true);
    selectTarget({ kind: 'range', host, range: wholeFieldRange(host) }, 'replace');
    expect(document.getSelection()?.toString()).toBe('abc');
  });
});

describe("the browser's spellcheck (task 4.9)", () => {
  function field(attribute: string | null): HTMLTextAreaElement {
    const el = document.createElement('textarea');
    if (attribute !== null) el.setAttribute('spellcheck', attribute);
    document.body.append(el);
    return el;
  }

  it.each([null, 'true', ''])('hides it and puts back exactly what was there (%j)', (before) => {
    const el = field(before);
    const restore = hideSpellcheck(el);
    expect(el.getAttribute('spellcheck')).toBe('false');
    restore?.();
    expect(el.getAttribute('spellcheck')).toBe(before);
    // Twice is the same as once.
    el.setAttribute('spellcheck', 'false');
    restore?.();
    expect(el.getAttribute('spellcheck')).toBe('false');
  });

  it('FLD-17: a field the site set to spellcheck="false" is left as it is', () => {
    for (const value of ['false', 'FALSE', ' false ']) {
      const el = field(value);
      expect(hideSpellcheck(el)).toBeNull();
      expect(el.getAttribute('spellcheck')).toBe(value);
    }
  });

  it('a value the site sets while Nib hides it wins', () => {
    const el = field(null);
    const restore = hideSpellcheck(el);
    el.setAttribute('spellcheck', 'true');
    restore?.();
    expect(el.getAttribute('spellcheck')).toBe('true');
  });

  it('a field that refuses the attribute is left as it was', () => {
    const el = field('true');
    const set = el.setAttribute.bind(el);
    el.setAttribute = (name: string, value: string) => {
      if (name !== 'spellcheck' || value !== 'false') set(name, value);
    };
    expect(hideSpellcheck(el)).toBeNull();
    expect(el.getAttribute('spellcheck')).toBe('true');
  });
});
