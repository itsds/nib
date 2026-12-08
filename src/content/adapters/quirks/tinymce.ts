import type { Quirk } from './quirk';

/**
 * TinyMCE: the editor is the `<body class="mce-content-body">` of an
 * iframe (FLD-10). Elements marked `data-mce-bogus` are TinyMCE's own
 * helpers (caret containers, resize handles), not your text.
 */
export const tinymce: Quirk = {
  name: 'tinymce',
  matches: (host) => host.classList.contains('mce-content-body'),
  extract: { hidden: '[data-mce-bogus="all"], .mce-visual-caret, [data-mce-caret]' },
  strategies: ['insert-text', 'paste', 'beforeinput'],
};
