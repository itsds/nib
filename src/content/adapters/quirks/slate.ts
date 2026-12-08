import type { Quirk } from './quirk';

/**
 * Slate: Discord and others. The root carries `data-slate-editor="true"`.
 * Empty text is a U+FEFF in a `data-slate-zero-width` span, which
 * normalisation drops; the placeholder is a `contenteditable="false"` span
 * marked `data-slate-placeholder`, skipped here so it is not read as a chip.
 * Void inlines (mentions) are `contenteditable="false"`. Slate models its
 * own document and handles `beforeinput` (`insertReplacementText`) best;
 * paste is the fallback (PLAN 4).
 */
export const slate: Quirk = {
  name: 'slate',
  matches: (host) => host.dataset.slateEditor === 'true',
  extract: { hidden: '[data-slate-placeholder]' },
  strategies: ['beforeinput', 'paste', 'insert-text'],
};
