import { isLocalServer } from './engine-settings';
import type { LogEntry } from './log';
import type { KeyState } from './messages';
import { CATEGORIES, type Settings } from './settings';

/**
 * "Copy diagnostics" (docs/PLAN.md task 4.7): a plain-text report for a bug
 * report. Nib's version, Chrome's version, the state of the key (never the
 * key), the settings as switches, counts and lengths (never the dictionary's
 * words or the style profile's text, never which sites, never your
 * LanguageTool server's address), and the last
 * events, which hold metadata only by construction (shared/log.ts, PRV-04).
 */

export interface ReportInput {
  version: string;
  userAgent: string;
  keyState: KeyState;
  settings: Settings;
  entries: readonly Pick<LogEntry, 't' | 'level' | 'event' | 'meta'>[];
  now: number;
}

/** "Chrome 131.0.6778.85", "Firefox 155.0" (FFX-11), or "unknown". */
export function browserVersion(userAgent: string): string {
  const firefox = /Firefox\/([\d.]+)/.exec(userAgent);
  if (firefox) return `Firefox ${firefox[1]}`;
  const match = /(?:Chrome|Chromium)\/([\d.]+)/.exec(userAgent);
  return match ? `Chrome ${match[1]}` : 'unknown';
}

/** Time in UTC with milliseconds: reports from anywhere line up. */
function time(t: number): string {
  return new Date(t).toISOString();
}

function metaText(meta: LogEntry['meta']): string {
  return Object.entries(meta)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ');
}

export function settingsSummary(settings: Settings): string[] {
  const sites = Object.values(settings.sites);
  const off = CATEGORIES.filter((c) => !settings.categories[c]);
  return [
    `settings version: ${settings.schemaVersion}; set up: ${settings.onboarded ? 'yes' : 'no'}; Nib: ${settings.enabled ? 'on' : 'off'}`,
    // The engine, and whether its server is on this computer: never the address (LTE-20).
    `live checks: ${settings.engine.check}${settings.engine.check === 'claude' ? '' : `; LanguageTool server: ${isLocalServer(settings.engine.languageToolUrl) ? 'this computer' : 'another computer'}`}`,
    `models: check ${settings.models.check} (effort ${settings.effort.check}), rewrite ${settings.models.rewrite} (effort ${settings.effort.rewrite})`,
    `English: ${settings.dialect}; confidence: ${settings.minConfidence}; types off: ${off.length ? off.join(', ') : 'none'}`,
    `sites: ${sites.length} (${sites.filter((s) => s.live).length} checking as you type)`,
    `dictionary: ${settings.dictionary.length} entries; style profile: ${settings.styleProfile.length} characters`,
    `budget: $${settings.budget.dailyUsd}/day, $${settings.budget.monthlyUsd}/month, hard stop ${settings.budget.hardStop ? 'on' : 'off'}`,
    `pause: ${settings.ui.debounceMs} ms; badge: ${settings.ui.showBadge ? 'shown' : 'hidden'}; hide browser spellcheck: ${settings.ui.hideNativeSpellcheck ? 'on' : 'off'}; paused: ${settings.pausedUntil !== null ? 'yes' : 'no'}`,
  ];
}

export function diagnosticsReport(input: ReportInput): string {
  const lines = [
    'Nib diagnostics',
    `created: ${time(input.now)}`,
    `Nib ${input.version}; ${browserVersion(input.userAgent)}`,
    `API key: ${input.keyState}`,
    ...settingsSummary(input.settings),
    '',
    `events (${input.entries.length}, oldest first):`,
    ...input.entries.map((e) =>
      [time(e.t), e.level, e.event, metaText(e.meta)].filter(Boolean).join(' '),
    ),
  ];
  return `${lines.join('\n')}\n`;
}
