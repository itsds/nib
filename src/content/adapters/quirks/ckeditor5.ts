import type { Quirk } from './quirk';

/**
 * CKEditor 5. The editable root has `ck-editor__editable`. Widgets are
 * `contenteditable="false"` islands, and the "type around" buttons inside
 * them are UI. A filler `<br data-cke-filler>` keeps an empty paragraph open,
 * so it reads as an empty line, like any `<p><br></p>`; the inline filler is
 * a run of word joiners (U+2060), which normalisation drops. CKEditor
 * handles the `beforeinput` from `insertText` in its own model.
 */
export const ckeditor5: Quirk = {
  name: 'ckeditor5',
  matches: (host) => host.classList.contains('ck-editor__editable'),
  extract: { hidden: '.ck-widget__type-around' },
  strategies: ['insert-text', 'paste', 'beforeinput'],
};
