// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { QUIRKS, quirkFor } from '../../../../src/content/adapters/quirks';
import { extract } from '../../../../src/content/textmodel/extract';
import { normalizeText } from '../../../../src/core/normalize';
import { editable } from '../../../helpers/fake-editing';

/**
 * Quirks (task 2.9) on DOM shaped like each library's own output. The real
 * libraries run in the E2E fixtures (tests/e2e/editors.spec.ts).
 */

/** A host with `attrs`, holding `markup`. */
function host(markup: string, attrs: Record<string, string> = {}): HTMLElement {
  const el = editable(markup);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

/** The model text Nib reads from `el` with its quirk. */
function read(el: HTMLElement): string {
  return normalizeText(extract(el, quirkFor(el)?.extract).text).text;
}

afterEach(() => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    'http://localhost/',
  );
});

describe('quirks', () => {
  it('each editor is recognised from its own DOM signature', () => {
    const cases: [string, Record<string, string>][] = [
      ['prosemirror', { class: 'ProseMirror' }],
      ['lexical', { 'data-lexical-editor': 'true' }],
      ['quill', { class: 'ql-editor' }],
      ['draft', { class: 'notranslate public-DraftEditor-content' }],
      ['slate', { 'data-slate-editor': 'true' }],
      ['tinymce', { class: 'mce-content-body', id: 'tinymce' }],
      ['ckeditor5', { class: 'ck ck-content ck-editor__editable ck-rounded-corners' }],
      ['gmail', { g_editable: 'true', role: 'textbox' }],
    ];
    for (const [name, attrs] of cases) expect(quirkFor(host('x', attrs))?.name, name).toBe(name);
    expect(quirkFor(host('x'))).toBeNull();
    expect(new Set(QUIRKS.map((q) => q.name)).size).toBe(QUIRKS.length);
  });

  it('Outlook is recognised by its address only', () => {
    const el = host('x', { role: 'textbox' });
    expect(quirkFor(el)).toBeNull();
    for (const url of ['https://outlook.office.com/mail/', 'https://outlook.live.com/mail/0/']) {
      (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
      expect(quirkFor(el)?.name).toBe('outlook');
    }
  });

  it("TXT-13: Outlook's prefixed reply history and signature in quoted mail are left out", () => {
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
      'https://outlook.office.com/mail/',
    );
    const el = host(
      '<div>Thanks, see you then.</div><div id="x_Signature">Sam</div>' +
        '<div id="x_divRplyFwdMsg">From: Alex</div>',
    );
    expect(read(el)).toBe('Thanks, see you then.');
  });

  it('ProseMirror: the separator image and the gap cursor are not text', () => {
    const el = host(
      '<p>ping <span contenteditable="false">@sam</span><img class="ProseMirror-separator" alt="">' +
        '<br class="ProseMirror-trailingBreak"></p><div class="ProseMirror-gapcursor"></div>',
      { class: 'ProseMirror' },
    );
    expect(read(el)).toBe('ping \ufffc');
  });

  it('Quill: an embed is one character, its guards are dropped, the cursor holder is skipped', () => {
    const el = host(
      '<p>ping <span class="mention">\ufeff<span contenteditable="false">@sam</span>\ufeff</span> now' +
        '<span class="ql-cursor"><span class="ql-cursor-inner">x</span></span></p>',
      { class: 'ql-editor' },
    );
    expect(read(el)).toBe('ping \ufffc now');
  });

  it('Slate: the placeholder is skipped, not read as a chip; zero-width fillers are dropped', () => {
    const el = host(
      '<div data-slate-node="element"><span data-slate-node="text"><span data-slate-leaf="true">' +
        '<span data-slate-placeholder="true" contenteditable="false">Message #general</span>' +
        '<span data-slate-zero-width="n" data-slate-length="0">\ufeff<br></span>' +
        '</span></span></div><div data-slate-node="element"><span data-slate-node="text">' +
        '<span data-slate-leaf="true"><span data-slate-string="true">hi there</span></span></span></div>',
      { 'data-slate-editor': 'true' },
    );
    expect(read(el)).toBe('\nhi there');
  });

  it('TinyMCE: its own helper elements are not text', () => {
    const el = host(
      '<p>teh end<span data-mce-bogus="all">resize</span></p>' +
        '<p data-mce-caret="before">\u00a0</p><div class="mce-visual-caret"></div>',
      { class: 'mce-content-body' },
    );
    expect(read(el)).toBe('teh end');
  });

  it('CKEditor 5: an empty paragraph is an empty line; widget buttons and inline fillers are not text', () => {
    const el = host(
      '<p>first\u2060\u2060\u2060\u2060\u2060\u2060\u2060</p><p><br data-cke-filler="true"></p>' +
        '<figure class="ck-widget" contenteditable="false"><img alt="x">' +
        '<div class="ck-widget__type-around">add</div></figure><p>last</p>',
      { class: 'ck-editor__editable' },
    );
    expect(read(el)).toBe('first\n\n\ufffc\nlast');
  });

  it('Draft.js and Lexical need nothing skipped; their strategy order is recorded', () => {
    expect(quirkFor(host('x', { class: 'public-DraftEditor-content' }))?.strategies?.[0]).toBe(
      'paste',
    );
    expect(quirkFor(host('x', { 'data-slate-editor': 'true' }))?.strategies?.[0]).toBe(
      'beforeinput',
    );
    expect(quirkFor(host('x', { 'data-lexical-editor': 'true' }))?.extract).toBeUndefined();
  });
});
