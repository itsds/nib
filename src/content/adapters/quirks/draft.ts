import type { Quirk } from './quirk';

/**
 * Draft.js: X. The editable root is `.public-DraftEditor-content`; each
 * block is re-rendered by React on every change, so ranges are always found
 * afresh (APL-13). Draft.js often ignores a scripted `insertText`, so a
 * paste goes first (PLAN 4). The placeholder sits outside the root.
 */
export const draft: Quirk = {
  name: 'draft',
  matches: (host) => host.classList.contains('public-DraftEditor-content'),
  strategies: ['paste', 'beforeinput', 'insert-text'],
};
