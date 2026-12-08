import type { Quirk } from './quirk';

/**
 * Lexical: WhatsApp Web and others. The root carries
 * `data-lexical-editor="true"`; decorator nodes (mentions, emoji images)
 * are `contenteditable="false"` or `<img>`, so they are one opaque
 * character each (FLD-16, TXT-20). Lexical handles `insertText`; paste is
 * the fallback (PLAN 4).
 */
export const lexical: Quirk = {
  name: 'lexical',
  matches: (host) => host.dataset.lexicalEditor === 'true',
  strategies: ['insert-text', 'paste', 'beforeinput'],
};
