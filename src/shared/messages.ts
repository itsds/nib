import { z } from './zod';
import { browser } from 'wxt/browser';
import { MAX_BATCH, MAX_DICTIONARY_WORD, MAX_REWRITE_CHARS, OPTIONS_SECTIONS } from './constants';
import { languageToolUrlSchema } from './engine-settings';
import { ERROR_CODES, NibError, type ErrorCode } from './errors';
import { isOrigin } from './guards';
import { COMMAND_NAMES, CONTENT_DIAG_KINDS, LOG_EVENTS, LOG_LEVELS } from './log';
import { CATEGORIES, FORMALITIES } from './settings';
import { usageStoreSchema } from './usage';
import { REWRITE_MODES } from './modes';
import { helperInfoSchema } from './desktop';

/**
 * The message protocol (docs/PLAN.md section 3.5). Every message is a
 * discriminated union member, validated with zod when it arrives. The
 * background only accepts messages whose `sender.id` is Nib's own ID
 * (src/background/router.ts). Nib never listens to `window.postMessage`.
 */

export const errorCodeSchema = z.enum(ERROR_CODES);
const modelFieldSchema = z.enum(['check', 'rewrite']);
const originSchema = z.string().refine(isOrigin, 'Not an origin');
const reqIdSchema = z.string().min(1).max(64);

/** Format check only. Real validation is the Test button. */
export const apiKeySchema = z
  .string()
  .trim()
  .min(8, 'That key looks too short.')
  .max(512, 'That key looks too long.')
  .regex(/^[\x21-\x7E]+$/, 'An API key has no spaces or special characters.');

// ---------------------------------------------------------------------------
// Check issues (the shape of docs/PLAN.md section 3.7, validated again in Phase 3)
// ---------------------------------------------------------------------------

export const issueSchema = z.object({
  paragraph_id: z.string(),
  original: z.string(),
  replacements: z.array(z.string()),
  context_before: z.string(),
  context_after: z.string(),
  category: z.enum(CATEGORIES),
  explanation: z.string(),
  confidence: z.enum(['high', 'medium']),
});
export type Issue = z.infer<typeof issueSchema>;

/** A dismiss key (core/issues.ts, issueKey): "i" and a hash in base 36. Never text. */
export const DISMISS_KEY_PATTERN = /^i[0-9a-z]{1,16}$/;

/**
 * An issue as a content script gets it, after the background's checks
 * (PLAN 3.3, step 6; core/issues.ts). Offsets are in the text of the unit
 * that was sent. `key` is the dismiss key: a hash, never text (task 3.10).
 */
export const liveIssueSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  original: z.string().min(1),
  replacements: z.array(z.string()).min(1),
  category: z.enum(CATEGORIES),
  explanation: z.string(),
  confidence: z.enum(['high', 'medium']),
  contextBefore: z.string(),
  contextAfter: z.string(),
  key: z.string().min(1).max(64),
});
export type LiveIssue = z.infer<typeof liveIssueSchema>;

export const checkResultSchema = z.object({
  /** One entry per unit sent, in any order. */
  results: z.array(z.object({ id: z.string(), issues: z.array(liveIssueSchema) })),
  /** Nib is paused: nothing was checked (USR-05). */
  paused: z.boolean().optional(),
});
export type CheckResultMessage = z.infer<typeof checkResultSchema>;

export const usageSchema = z.object({
  inTokens: z.number().int().nonnegative(),
  outTokens: z.number().int().nonnegative(),
  model: z.string(),
});
export type Usage = z.infer<typeof usageSchema>;

// ---------------------------------------------------------------------------
// Requests: runtime.sendMessage -> background, answered with an Envelope
// ---------------------------------------------------------------------------

/** A word or short phrase for the dictionary: one line, as you typed it. */
export { MAX_DICTIONARY_WORD };
export const dictionaryWordSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_DICTIONARY_WORD)
  .regex(/^[^\r\n]+$/);

const paragraphSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().max(MAX_BATCH.chars),
  contextBefore: z.string().max(MAX_BATCH.chars).optional(),
});

export const requestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('key.status') }),
  z.object({ type: z.literal('key.set'), apiKey: apiKeySchema }),
  z.object({ type: z.literal('key.clear') }),
  /** Tests the typed key when given (and saves it if it works), otherwise the saved key. */
  z.object({ type: z.literal('key.test'), apiKey: apiKeySchema.optional() }),
  z.object({
    type: z.literal('check.request'),
    reqId: reqIdSchema,
    fieldKey: z.string().min(1).max(200),
    /**
     * The page's origin, for the diagnostics. Absent on Nib's own pages. The
     * background decides by the sender's address, never by this (PRV-01).
     */
    site: originSchema.optional(),
    formality: z.enum(FORMALITIES),
    paragraphs: z.array(paragraphSchema).min(1).max(MAX_BATCH.paragraphs),
  }),
  /** Stop checks of a field, waiting or running: it was sent, cleared or removed (TIM-09, FLD-13). */
  z.object({ type: z.literal('check.cancel'), fieldKey: z.string().min(1).max(200) }),
  z.object({ type: z.literal('budget.status') }),
  /** Suggestions you accepted in a field (Accept or Fix all): a count only (task 4.6). */
  z.object({ type: z.literal('usage.accepted'), count: z.number().int().min(1).max(1_000) }),
  /** The usage dashboard (task 4.6): numbers and model IDs only. */
  z.object({ type: z.literal('usage.get') }),
  /** "Add to dictionary" on a card (USR-03). Stored in your settings, never logged. */
  z.object({ type: z.literal('dictionary.add'), word: dictionaryWordSchema }),
  /** "Dismiss" on a card: kept for 30 days by its key, a hash (task 3.10, USR-02). */
  z.object({ type: z.literal('dismiss.add'), key: z.string().regex(DISMISS_KEY_PATTERN) }),
  /** "Turn off this type" on a card (USR-02). */
  z.object({ type: z.literal('category.off'), category: z.enum(CATEGORIES) }),
  /** What a content script needs to know. Content scripts can't read chrome.storage (PLAN 3.10, rule 1). */
  z.object({ type: z.literal('content.config') }),
  /** Open Options, at one section when an error names the setting that fixes it (task 5.5). */
  z.object({ type: z.literal('options.open'), section: z.enum(OPTIONS_SECTIONS).optional() }),
  z.object({ type: z.literal('site.toggle'), origin: originSchema, enabled: z.boolean() }),
  /**
   * The popup is about to ask for access to this site (FFX-03): if Firefox
   * closes the popup when its prompt opens, the background turns the site on
   * once access to it is given.
   */
  z.object({ type: z.literal('site.intent'), origin: originSchema }),
  z.object({ type: z.literal('pause.set'), until: z.number().int().nonnegative().nullable() }),
  /** A content script showed a one-time notice (FLD-20): don't show it again. */
  z.object({ type: z.literal('notice.shown'), notice: z.enum(['other-checker']) }),
  /**
   * A content script's diagnostics event (PRV-10): a kind from a fixed list
   * and counts, nothing else. Its own event name only, so a page's script
   * in Nib's content world couldn't log "key saved" either.
   */
  z.object({
    type: z.literal('diag.event'),
    event: z.literal('diag'),
    meta: z
      .object({
        kind: z.enum(CONTENT_DIAG_KINDS),
        ok: z.boolean().optional(),
        count: z.number().int().nonnegative().max(1_000_000).optional(),
        chars: z.number().int().nonnegative().max(10_000_000).optional(),
      })
      .strict(),
  }),
  /** Export settings (task 4.8): the key only if you ticked it. Built in the background. */
  z.object({ type: z.literal('settings.export'), includeKey: z.boolean() }),
  /** Import a settings file (task 4.8): checked whole in the background; refused if anything is wrong. */
  z.object({ type: z.literal('settings.import'), text: z.string().max(2_000_000) }),
  /** The diagnostics page (task 4.7): the last events, metadata only. */
  z.object({ type: z.literal('diag.list') }),
  z.object({ type: z.literal('diag.clear') }),
  /**
   * Options → Test connection (Phase 6c): the background sends a fixed
   * sentence to the LanguageTool server at this address, never your text.
   */
  z.object({ type: z.literal('server.test'), url: languageToolUrlSchema }),
  /** Options → Desktop helper (Phase 6b): the connection's state, never text. */
  z.object({ type: z.literal('desktop.status') }),
  /** Options → Desktop helper: connect now (after you turned it on, or "Check again"). */
  z.object({ type: z.literal('desktop.connect') }),
]);

export type Request = z.infer<typeof requestSchema>;
export type RequestType = Request['type'];
export type RequestOf<T extends RequestType> = Extract<Request, { type: T }>;

/** Who may send each request. Key and site changes come only from Nib's own pages. */
export const REQUEST_ACCESS: Readonly<Record<RequestType, 'extension-page' | 'any'>> = {
  'key.status': 'any',
  'key.set': 'extension-page',
  'key.clear': 'extension-page',
  'key.test': 'extension-page',
  'check.request': 'any',
  'check.cancel': 'any',
  'budget.status': 'any',
  'usage.accepted': 'any',
  'usage.get': 'extension-page',
  // You pressed the card's button; the content script sends nothing else.
  'dictionary.add': 'any',
  'dismiss.add': 'any',
  'category.off': 'any',
  'content.config': 'any',
  'options.open': 'any',
  'site.toggle': 'extension-page',
  'site.intent': 'extension-page',
  'pause.set': 'extension-page',
  'notice.shown': 'any',
  'diag.event': 'any',
  'settings.export': 'extension-page',
  'settings.import': 'extension-page',
  'diag.list': 'extension-page',
  'diag.clear': 'extension-page',
  'server.test': 'extension-page',
  'desktop.status': 'extension-page',
  'desktop.connect': 'extension-page',
};

/** `missing`: no key saved. `unknown`: saved but not tested yet. */
export const keyStateSchema = z.enum(['missing', 'unknown', 'valid', 'invalid']);

/** What a content script needs for live checks (task 3.1). Switches and numbers only. */
export const liveConfigSchema = z
  .object({
    /** The site's `live` switch (PLAN 3.6). */
    on: z.boolean(),
    formality: z.enum(FORMALITIES),
    /** When a pause ends, so it ends on its own (USR-05). Null: no pause, or switched off. */
    pausedUntil: z.number().nullable(),
    debounceMs: z.number().int().positive(),
    hoverDelayMs: z.number().int().nonnegative(),
    /** Hide the browser's own spelling underlines in the fields Nib checks (task 4.9). */
    hideSpellcheck: z.boolean(),
    /**
     * Phase 6c: live checks need your API key (Claude). LanguageTool and
     * hybrid don't: hybrid's LanguageTool half works without one (LTE-01).
     */
    needsKey: z.boolean(),
    /**
     * Live checks wait for a connection: Claude, or a LanguageTool server on
     * another computer (LTE-18). Never the server's address (LTE-20).
     */
    needsNetwork: z.boolean(),
  })
  .strict();
export type LiveConfigMessage = z.infer<typeof liveConfigSchema>;
export type KeyState = z.infer<typeof keyStateSchema>;

export const keyTestResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), saved: z.boolean(), latencyMs: z.number().nonnegative() }),
  z.object({
    ok: z.literal(false),
    code: errorCodeSchema,
    field: modelFieldSchema.nullable(),
    saved: z.boolean(),
  }),
]);
export type KeyTestResult = z.infer<typeof keyTestResultSchema>;

/**
 * The desktop helper's connection, as Options shows it (Phase 6b).
 * `off`: you haven't turned it on. `not-installed`: the helper isn't set up
 * for this browser (DSK-27). `forbidden`: it is, for another Nib ID (DSK-28).
 * `not-running`: the browser started the bridge, but the tray isn't running
 * (DSK-26). `update-helper` / `update-nib`: their protocols differ (DSK-32).
 */
export const DESKTOP_STATES = [
  'off',
  'connecting',
  'not-installed',
  'forbidden',
  'not-running',
  'connected',
  'update-helper',
  'update-nib',
  'failed',
] as const;
export type DesktopState = (typeof DESKTOP_STATES)[number];

export const desktopStatusSchema = z
  .object({
    /** Nib has the optional `nativeMessaging` permission: you turned the helper on. */
    on: z.boolean(),
    state: z.enum(DESKTOP_STATES),
    /** This Nib's ID: Set up asks for it in Chrome (Firefox's is fixed). */
    extensionId: z.string().min(1).max(64),
    browser: z.enum(['chrome', 'firefox']),
    /** What the tray said about itself, once it answered. */
    helper: helperInfoSchema.optional(),
  })
  .strict();
export type DesktopStatus = z.infer<typeof desktopStatusSchema>;

export const responseSchemas = {
  // The key itself is never part of any response (PRV-03).
  'key.status': z.object({ state: keyStateSchema }).strict(),
  'key.set': z.object({ saved: z.literal(true) }),
  'key.clear': z.object({ cleared: z.literal(true) }),
  'key.test': keyTestResultSchema,
  // The answer comes back in the reply: a content script can't be pushed to
  // after it is gone, and the reply can't reach the wrong frame (TIM-15).
  'check.request': checkResultSchema,
  'check.cancel': z.object({ cancelled: z.number().int().nonnegative() }),
  'budget.status': z.object({
    spentTodayUsd: z.number().nonnegative(),
    capUsd: z.number().nonnegative(),
    spentMonthUsd: z.number().nonnegative(),
    monthlyCapUsd: z.number().nonnegative(),
    state: z.enum(['ok', 'warn', 'stop']),
    limit: z.enum(['day', 'month']),
  }),
  'usage.accepted': z.object({ recorded: z.literal(true) }),
  'usage.get': usageStoreSchema,
  'content.config': z
    .object({
      /** Nib's content script is registered for this site, or this is one of Nib's own pages. */
      siteEnabled: z.boolean(),
      showBadge: z.boolean(),
      paused: z.boolean(),
      theme: z.enum(['auto', 'light', 'dark']),
      keyState: keyStateSchema,
      /** The one-time notice about another checker was shown already (FLD-20). */
      checkerNoticeShown: z.boolean(),
      /** Developer builds only: the debug overlay is on (task 2.12). Production never sends it. */
      debugOverlay: z.boolean().optional(),
      /** Live checking (Phase 3). Only for an enabled site or one of Nib's own pages. */
      live: liveConfigSchema.optional(),
    })
    .strict(),
  'dictionary.add': z.object({ result: z.enum(['added', 'exists', 'full']) }),
  'dismiss.add': z.object({ result: z.enum(['added', 'exists']) }),
  'category.off': z.object({ off: z.literal(true) }),
  'options.open': z.object({ opened: z.literal(true) }),
  'site.toggle': z.object({ enabled: z.boolean() }),
  'site.intent': z.object({ noted: z.literal(true) }),
  'pause.set': z.object({ pausedUntil: z.number().nullable() }),
  'notice.shown': z.object({ recorded: z.literal(true) }),
  'diag.event': z.object({ recorded: z.boolean() }),
  'settings.export': z.object({ text: z.string(), withKey: z.boolean() }),
  'settings.import': z.discriminatedUnion('result', [
    z.object({
      result: z.literal('imported'),
      /** Sites now on. */
      sites: z.number().int().nonnegative(),
      /** Sites in the file that Chrome gave no access to: left out. */
      needAccess: z.array(z.string()),
      key: z.boolean(),
    }),
    z.object({ result: z.literal('refused'), message: z.string() }),
  ]),
  'diag.list': z.object({
    entries: z.array(
      z.object({
        t: z.number(),
        level: z.enum(LOG_LEVELS),
        event: z.enum(LOG_EVENTS),
        meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
      }),
    ),
  }),
  'diag.clear': z.object({ cleared: z.literal(true) }),
  'server.test': z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), latencyMs: z.number().nonnegative(), version: z.string() }),
    z.object({ ok: z.literal(false), code: errorCodeSchema }),
  ]),
  'desktop.status': desktopStatusSchema,
  'desktop.connect': desktopStatusSchema,
} satisfies Record<RequestType, z.ZodType>;

export type ResponseOf<T extends RequestType> = z.infer<(typeof responseSchemas)[T]>;

export const envelopeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), code: errorCodeSchema }),
]);
export type Envelope = { ok: true; data: unknown } | { ok: false; code: ErrorCode };

// ---------------------------------------------------------------------------
// Pushes: background -> content (tabs.sendMessage)
// ---------------------------------------------------------------------------

export const pushSchema = z.discriminatedUnion('type', [
  /** Is a Nib content script running in this tab? Answered with `{ pong: true }`. */
  z.object({ type: z.literal('nib.ping') }),
  /**
   * The hotkey or the context menu: open the panel, or close it if it's open (USR-07).
   * `focused`: only the innermost focused frame answers. `this`: the frame the
   * background addressed with `frameId` answers.
   */
  z.object({
    type: z.literal('panel.toggle'),
    source: z.enum(['command', 'menu']),
    target: z.enum(['focused', 'this']),
  }),
  /** The site was turned off or its permission removed: remove Nib's UI now (USR-04, EXT-04). */
  z.object({ type: z.literal('site.disabled'), origin: originSchema }),
  /** Settings changed: ask for `content.config` again. */
  z.object({ type: z.literal('config.changed') }),
  /**
   * The `next-issue` hotkey (OVL-15): the innermost focused frame opens a
   * focused card on the next underline after the caret.
   */
  z.object({ type: z.literal('issue.next') }),
  /**
   * The context menu's "Add to Nib's dictionary" (task 4.3): how it went, for
   * a toast in the frame you right-clicked. Never the word.
   */
  z.object({
    type: z.literal('dictionary.result'),
    result: z.enum(['added', 'exists', 'full', 'invalid']),
  }),
  /** The `toggle-site` hotkey (task 4.10) turned live checking on or off here: a toast in the top frame. */
  z.object({ type: z.literal('live.toggled'), on: z.boolean() }),
]);
export type Push = z.infer<typeof pushSchema>;

// ---------------------------------------------------------------------------
// Port "rewrite" (streaming, Phase 1)
// ---------------------------------------------------------------------------

export const REWRITE_PORT = 'rewrite';
export { MODE_LABELS, REWRITE_MODES, type RewriteMode } from './modes';

export const rewriteClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start'),
    mode: z.enum(REWRITE_MODES),
    // Longer text gets TOO_LARGE from the background (RWR-10), not a schema error.
    text: z
      .string()
      .min(1)
      .max(MAX_REWRITE_CHARS * 4),
    instruction: z.string().max(1_000).optional(),
    site: originSchema.nullable(),
    /** You confirmed a rewrite over the daily cap (only allowed when hard stop is off, NET-07). */
    confirmOverBudget: z.boolean().optional(),
  }),
  z.object({ type: z.literal('cancel') }),
  /**
   * Sent every few seconds while a rewrite runs. Each message resets Chrome's
   * idle timer, so the service worker isn't stopped mid-stream (EXT-01).
   */
  z.object({ type: z.literal('keepalive') }),
]);
export type RewriteClientMessage = z.infer<typeof rewriteClientMessageSchema>;

export const rewriteServerMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('thinking') }),
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({
    type: z.literal('done'),
    fullText: z.string(),
    usage: usageSchema,
    stopReason: z.string().nullable(),
  }),
  z.object({
    type: z.literal('error'),
    code: errorCodeSchema,
    /** BUDGET_EXCEEDED only: you may confirm and go over the cap (hard stop is off). */
    canOverride: z.boolean().optional(),
  }),
]);
export type RewriteServerMessage = z.infer<typeof rewriteServerMessageSchema>;

export const commandNameSchema = z.enum(COMMAND_NAMES);

// ---------------------------------------------------------------------------
// Client helper
// ---------------------------------------------------------------------------

export type SendFn = (message: unknown) => Promise<unknown>;

const defaultSend: SendFn = (message) => browser.runtime.sendMessage(message);

/**
 * Send a request to the background and validate the answer. Throws a NibError
 * with the background's code, or BAD_RESPONSE / UNKNOWN when the answer is
 * missing or malformed.
 */
export async function sendRequest<T extends RequestType>(
  request: RequestOf<T>,
  send: SendFn = defaultSend,
): Promise<ResponseOf<T>> {
  let raw: unknown;
  try {
    raw = await send(request);
  } catch {
    throw new NibError('UNKNOWN');
  }
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) throw new NibError('BAD_RESPONSE');
  if (!envelope.data.ok) throw new NibError(envelope.data.code);
  const schema: z.ZodType = responseSchemas[request.type];
  const data = schema.safeParse(envelope.data.data);
  if (!data.success) throw new NibError('BAD_RESPONSE');
  return data.data as ResponseOf<T>;
}
