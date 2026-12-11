import { BROWSER, type BrowserKind, restrictedHosts } from './platform';
import type { Formality, Settings } from './settings';

/**
 * Sites Nib knows about (docs/PLAN.md section 3.6) and URL helpers shared by
 * the background, the popup and the content script. Pure functions: no DOM,
 * no chrome.* calls.
 */

export interface PresetSite {
  readonly id: string;
  readonly name: string;
  readonly origins: readonly string[];
  readonly formality: Formality;
}

export const PRESET_SITES: readonly PresetSite[] = [
  { id: 'gmail', name: 'Gmail', origins: ['https://mail.google.com'], formality: 'neutral' },
  {
    id: 'outlook',
    name: 'Outlook (web)',
    origins: [
      'https://outlook.office.com',
      'https://outlook.live.com',
      'https://outlook.office365.com',
    ],
    formality: 'neutral',
  },
  { id: 'linkedin', name: 'LinkedIn', origins: ['https://www.linkedin.com'], formality: 'formal' },
  { id: 'claude', name: 'claude.ai', origins: ['https://claude.ai'], formality: 'casual' },
  { id: 'chatgpt', name: 'ChatGPT', origins: ['https://chatgpt.com'], formality: 'casual' },
  { id: 'slack', name: 'Slack (web)', origins: ['https://app.slack.com'], formality: 'casual' },
  {
    id: 'whatsapp',
    name: 'WhatsApp Web',
    origins: ['https://web.whatsapp.com'],
    formality: 'casual',
  },
  { id: 'github', name: 'GitHub', origins: ['https://github.com'], formality: 'neutral' },
];

export function presetFor(origin: string): PresetSite | null {
  return PRESET_SITES.find((site) => site.origins.includes(origin)) ?? null;
}

/** The formality a site starts with: its preset's, otherwise neutral. */
export function defaultFormality(origin: string): Formality {
  return presetFor(origin)?.formality ?? 'neutral';
}

/** The web origin of a URL (`https://mail.google.com`), or null for anything that isn't http(s). */
export function originOf(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * The match pattern for an origin, used for permissions and content-script
 * registration. Chrome match patterns can't carry a port, so the pattern
 * covers every port of that host.
 */
export function originPattern(origin: string): string {
  const url = new URL(origin);
  return `${url.protocol}//${url.hostname}/*`;
}

/**
 * Where Nib can work.
 * - `restricted`: the browser lets no extension run there: in Chrome, chrome://
 *   pages, the Web Store, the PDF viewer, view-source: (EXT-07); in Firefox,
 *   about: pages, addons.mozilla.org and Mozilla's other restricted domains,
 *   reader view, the PDF viewer, view-source: (FFX-08).
 * - `canvas`: the editor draws text on a canvas, so Nib can't read it (FLD-18):
 *   Google Docs, Sheets, Slides, Drawings, Figma. Nib reads nothing there; the
 *   hotkey opens its clipboard panel instead (Phase 6d).
 */
export type PageSupport = 'ok' | 'restricted' | 'canvas';

export function pageSupport(
  url: string | undefined | null,
  browser: BrowserKind = BROWSER,
): PageSupport {
  if (!url || originOf(url) === null) return 'restricted';
  const { hostname, pathname } = new URL(url);
  // Firefox's own pages (about:, moz-extension:, reader view) aren't http(s) (FFX-08).
  if (restrictedHosts(browser).includes(hostname)) return 'restricted';
  if (
    browser === 'chrome' &&
    hostname === 'chrome.google.com' &&
    pathname.startsWith('/webstore')
  ) {
    return 'restricted';
  }
  if (/\.pdf$/i.test(pathname)) return 'restricted';
  if (
    CANVAS_EDITORS.some((editor) => editor.hosts.includes(hostname) && editor.path.test(pathname))
  ) {
    return 'canvas';
  }
  return 'ok';
}

/**
 * Editors that draw their text on a canvas, so Nib can't read it (FLD-18).
 * On these pages Nib reads nothing: the hotkey opens its clipboard panel
 * (Phase 6d, CLP-01, CLP-02). Other pages of the same hosts (the Docs file
 * list, Google Forms, Figma's file browser) are ordinary pages.
 */
const CANVAS_EDITORS: readonly { hosts: readonly string[]; path: RegExp }[] = [
  // Google Docs, Sheets, Slides and Drawings: a file (`/d/<id>`), also under
  // another account (`/u/1/d/<id>`). Their file lists aren't editors.
  {
    hosts: ['docs.google.com'],
    path: /^\/(document|spreadsheets|presentation|drawings)\/(u\/\d+\/)?d\//,
  },
  // Figma: design files, FigJam boards and Figma Slides (PLAN section 4).
  { hosts: ['www.figma.com', 'figma.com'], path: /^\/(design|file|board|slides)\// },
];

/** Is this origin one of your enabled sites? */
export function isOriginEnabled(settings: Pick<Settings, 'sites'>, origin: string | null): boolean {
  return origin !== null && Object.hasOwn(settings.sites, origin);
}

/** Nib's practice page, relative to the extension's root. */
export const PRACTICE_PAGE = 'practice.html';

/** What the popup says about the page you're on (EXT-07, FLD-18). */
export type SiteView =
  | { kind: 'restricted' }
  | { kind: 'practice' }
  | { kind: 'canvas'; origin: string; host: string }
  | { kind: 'enabled' | 'off'; origin: string; host: string };

/** `extensionOrigin` is `chrome.runtime.getURL('/')`, to recognise the practice page. */
export function describeSite(
  url: string | undefined | null,
  settings: Pick<Settings, 'sites'>,
  extensionOrigin?: string,
): SiteView {
  if (extensionOrigin && url?.startsWith(`${extensionOrigin}${PRACTICE_PAGE}`)) {
    return { kind: 'practice' };
  }
  const origin = pageSupport(url) === 'restricted' ? null : originOf(url ?? '');
  if (!origin) return { kind: 'restricted' };
  const host = new URL(origin).host;
  if (pageSupport(url) === 'canvas') return { kind: 'canvas', origin, host };
  return { kind: isOriginEnabled(settings, origin) ? 'enabled' : 'off', origin, host };
}

/**
 * What you typed into "Add a site" (task 4.2): `notion.so`,
 * `https://www.notion.so/some/page` or `http://localhost:3000`, as an origin.
 * A bare name gets https. Returns null for anything Nib can't run on.
 */
export function parseSiteInput(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const origin = originOf(withScheme);
  if (!origin) return null;
  const { hostname } = new URL(origin);
  // A host name needs a dot (example.com), except localhost.
  if (hostname !== 'localhost' && !/^[^.]+(\.[^.]+)+$/.test(hostname)) return null;
  if (pageSupport(origin) !== 'ok') return null;
  return origin;
}

/** A site's name for lists: its preset's name, otherwise its host. */
export function siteLabel(origin: string): string {
  const preset = presetFor(origin);
  const host = new URL(origin).host;
  if (!preset) return host;
  return preset.origins.length > 1 ? `${preset.name} — ${host}` : preset.name;
}
