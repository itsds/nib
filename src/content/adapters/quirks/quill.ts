import type { Quirk } from './quirk';

/**
 * Quill: LinkedIn, Slack and Gemini style editors. The editable root is
 * `.ql-editor`. Embeds (mentions, emoji) wrap a `contenteditable="false"`
 * node between two U+FEFF guard characters, which normalisation drops; the
 * `.ql-cursor` span holds a placeholder caret and is not text. The
 * placeholder is CSS on `.ql-blank`.
 */
export const quill: Quirk = {
  name: 'quill',
  matches: (host) => host.classList.contains('ql-editor'),
  extract: { hidden: '.ql-cursor' },
  strategies: ['insert-text', 'paste', 'beforeinput'],
};
