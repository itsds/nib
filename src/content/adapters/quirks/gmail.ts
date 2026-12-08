import type { Quirk } from './quirk';

/**
 * Gmail's compose body (`g_editable="true"`, role textbox). Quoted replies
 * (`.gmail_quote`) and signatures (`.gmail_signature`) are left out for
 * every editor (TXT-13, content/scope.ts). Smart Compose's grey suggestion
 * is expected to be hidden from assistive tech (`aria-hidden`), which
 * extraction skips everywhere (TXT-12); the hands-on check on real Gmail
 * confirms it (SITE-GM-03).
 */
export const gmail: Quirk = {
  name: 'gmail',
  matches: (host) => host.getAttribute('g_editable') === 'true',
  strategies: ['insert-text', 'paste', 'beforeinput'],
};
