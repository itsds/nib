import { type Quirk, hostnameOf } from './quirk';

/** Outlook on the web: Outlook.com, Microsoft 365 and the new cloud.microsoft address. */
const OUTLOOK_HOSTS = new Set([
  'outlook.live.com',
  'outlook.office.com',
  'outlook.office365.com',
  'outlook.cloud.microsoft',
]);

/**
 * Outlook on the web (a RoosterJS contenteditable). It has no DOM signature
 * of its own, so it is matched by address. Reply history (`#divRplyFwdMsg`,
 * `#appendonsend`) and the signature (`#Signature`) are left out for every
 * editor (TXT-13); in a forwarded or quoted message the same ids carry an
 * `x_` prefix.
 */
export const outlook: Quirk = {
  name: 'outlook',
  matches: (host) => OUTLOOK_HOSTS.has(hostnameOf(host)),
  extract: { exclude: '[id^="x_divRplyFwdMsg"], [id^="x_Signature"], [id^="x_appendonsend"]' },
  strategies: ['insert-text', 'paste', 'beforeinput'],
};
