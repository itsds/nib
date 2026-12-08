import type { Quirk } from './quirk';

/**
 * ProseMirror: claude.ai, ChatGPT (and Tiptap-based editors). Its root has
 * the `ProseMirror` class. In lines that end with an inline node it adds an
 * `<img class="ProseMirror-separator">` and a trailing `<br>`, which are not
 * text; the gap cursor is a widget. Placeholders are CSS `::before` content,
 * so they are never in the DOM text. ProseMirror reads `beforeinput`, so
 * `insertText` goes through its own transaction and undo history.
 */
export const prosemirror: Quirk = {
  name: 'prosemirror',
  matches: (host) => host.classList.contains('ProseMirror'),
  extract: { hidden: '.ProseMirror-separator, .ProseMirror-gapcursor' },
  strategies: ['insert-text', 'beforeinput', 'paste'],
};
