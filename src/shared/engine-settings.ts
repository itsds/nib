import { z } from 'zod';

/**
 * Which engine runs live checks, and where your LanguageTool server is
 * (docs/PLAN.md Phase 6c, task 6c.1). Pure functions, shared by the
 * background, Options and the settings migration: no DOM, no chrome.*.
 *
 * Rewrites always use Claude. Live checks use Claude (the default),
 * LanguageTool, or both: hybrid takes correctness (spelling, grammar,
 * punctuation) from LanguageTool and the rest from Claude (LTE-16).
 */

export const CHECK_ENGINES = ['claude', 'languagetool', 'hybrid'] as const;
export type CheckEngine = (typeof CHECK_ENGINES)[number];

/** LanguageTool's own default port when you run its server; the Docker command in USAGE.md maps to it. */
export const DEFAULT_LANGUAGETOOL_URL = 'http://localhost:8081';
/**
 * The "model" a LanguageTool check is recorded under in the usage meter. It
 * is priced at $0 (src/core/cost.ts): a server you run costs Nib nothing
 * (LTE-17).
 */
export const LANGUAGETOOL_MODEL = 'languagetool';

/** A server address longer than this isn't one. */
export const MAX_SERVER_URL = 200;

export type ServerUrlProblem = 'invalid' | 'scheme' | 'credentials' | 'query' | 'insecure';

export type ServerUrlResult = { ok: true; url: string } | { ok: false; problem: ServerUrlProblem };

/** What Options says about an address it can't use (LTE-09). */
export const SERVER_URL_MESSAGES: Readonly<Record<ServerUrlProblem, string>> = {
  invalid: "That isn't a web address. Example: http://localhost:8081",
  scheme: 'Use an address that starts with http:// or https://.',
  credentials: 'Leave the user name and password out of the address.',
  query: 'Leave out anything after ? or #.',
  insecure:
    'Plain http only works for a server on this computer (localhost). Use https for a server on another computer.',
};

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** This computer: `localhost`, `127.x.x.x` or `[::1]`. Text sent there never leaves it. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '[::1]') return true;
  return /^127(\.\d{1,3}){3}$/.test(host);
}

/**
 * LTE-09: the server's base address from what you typed. A missing scheme
 * means http; a trailing `/`, `/v2` or `/v2/check` goes (Nib adds the API's
 * path itself). Refused: anything but http(s), a user name or password, a
 * query or fragment, and plain http to another computer (your text would
 * cross the network unencrypted).
 */
export function normalizeServerUrl(input: string): ServerUrlResult {
  const typed = input.trim();
  if (!typed || typed.length > MAX_SERVER_URL) return { ok: false, problem: 'invalid' };
  const withScheme = SCHEME.test(typed) ? typed : `http://${typed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, problem: 'invalid' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    return { ok: false, problem: 'scheme' };
  if (!url.hostname) return { ok: false, problem: 'invalid' };
  if (url.username || url.password) return { ok: false, problem: 'credentials' };
  if (url.search || url.hash || typed.includes('?') || typed.includes('#')) {
    return { ok: false, problem: 'query' };
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    return { ok: false, problem: 'insecure' };
  }
  let path = url.pathname.replace(/\/+$/, '');
  path = path.replace(/\/v2(\/(check|languages))?$/i, '').replace(/\/+$/, '');
  return { ok: true, url: `${url.protocol}//${url.host}${path}` };
}

/** True for an address exactly as Nib stores it: already normalised. */
export function isServerUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const result = normalizeServerUrl(value);
  return result.ok && result.url === value;
}

export const languageToolUrlSchema = z
  .string()
  .refine(isServerUrl, 'Not a LanguageTool server address (http on this computer, or https)');

/** True when the server runs on this computer (LTE-18: it keeps working offline). */
export function isLocalServer(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** The address of one LanguageTool API call. */
export function serverEndpoint(url: string, path: 'check' | 'languages'): string {
  return `${url}/v2/${path}`;
}

/**
 * The match pattern Chrome's access is asked for (LTE-08). Like a site's
 * (shared/sites.ts), it covers every port of the host: Chrome's patterns
 * carry no port.
 */
export function serverPattern(url: string): string {
  const parsed = new URL(url);
  return `${parsed.protocol}//${parsed.hostname}/*`;
}

/** Does this engine ask LanguageTool? */
export function usesLanguageTool(engine: CheckEngine): boolean {
  return engine !== 'claude';
}

/** Does this engine's live check need an API key? Only Claude alone; hybrid skips Claude's half without one (LTE-01, LTE-16). */
export function checkNeedsKey(engine: CheckEngine): boolean {
  return engine === 'claude';
}

/**
 * Do live checks wait for a connection (NET-05, LTE-18)? Claude does, and so
 * does a LanguageTool server on another computer. Hybrid with a server on
 * this computer goes on with LanguageTool's half.
 */
export function checkNeedsNetwork(engine: CheckEngine, url: string): boolean {
  if (engine === 'claude') return true;
  return !isLocalServer(url);
}
