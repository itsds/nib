import { z } from './zod';
import { MAX_REWRITE_CHARS, OPTIONS_SECTIONS } from './constants';
import { ERROR_CODES } from './errors';
import { REWRITE_MODES } from './modes';

/**
 * The desktop helper's protocol (docs/PLAN.md, Phase 6b). The helper
 * (`helper/`, Go) has two roles: the tray, which owns the hotkey, and the
 * bridge, which the browser starts for Nib and which relays between Nib's
 * background and the tray. Every message is JSON in a native-messaging frame.
 * `helper/internal/protocol` is the Go side; both test suites read
 * `helper/internal/protocol/testdata/examples.json` (DSK-33).
 *
 * Text moves in two messages only: `rewrite.start` (your selection) and
 * `rewrite.done` (the rewrite). Progress is a count, never text.
 */

/** The host's name, in the manifests the helper's Set up writes. */
export const DESKTOP_HOST = 'com.itsds.nib';
/** Raised when a message changes in a way the other side can't read (DSK-32). */
export const DESKTOP_PROTOCOL = 1;
/** Chrome and Firefox refuse bigger messages from a host; Nib sends none either (DSK-33). */
export const DESKTOP_MAX_MESSAGE_BYTES = 1024 * 1024;
/** How often, at most, the background tells the helper how far a rewrite is. */
export const DESKTOP_PROGRESS_MS = 250;
/** At most this many warnings go to the helper, each this long at most. */
export const DESKTOP_MAX_WARNINGS = 8;
export const DESKTOP_MAX_WARNING_CHARS = 300;

const versionSchema = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
const protocolSchema = z.number().int().min(1).max(1_000);
/** A rewrite's ID, made by the tray: letters, digits and dashes. Never text. */
const idSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

export const DESKTOP_OSES = ['windows', 'macos', 'linux'] as const;
export const HOTKEY_STATES = ['ok', 'taken', 'invalid'] as const;
export const ACCESSIBILITY_STATES = ['ok', 'missing', 'not-needed'] as const;

/** What the tray says about itself in `hello`: Options shows it. */
export const helperInfoSchema = z
  .object({
    version: versionSchema,
    protocol: protocolSchema,
    os: z.enum(DESKTOP_OSES),
    /** The hotkey's name, as the helper shows it ("Ctrl+Alt+Space"). */
    hotkey: z.string().regex(/^[A-Za-z0-9+ ]{1,48}$/),
    /** `taken`: another app or the system has it (DSK-02). */
    hotkeyState: z.enum(HOTKEY_STATES),
    /** macOS: may the helper send Ctrl+C and Ctrl+V (DSK-38). */
    accessibility: z.enum(ACCESSIBILITY_STATES),
  })
  .strict();
export type HelperInfo = z.infer<typeof helperInfoSchema>;

/** From the helper (the bridge or the tray) to Nib. */
export const fromHelperSchema = z.discriminatedUnion('type', [
  /** From the bridge itself: is the tray there? Sent at start and on every change (DSK-26). */
  z
    .object({
      type: z.literal('bridge'),
      state: z.enum(['waiting', 'connected']),
      version: versionSchema,
      protocol: protocolSchema,
    })
    .strict(),
  /** The tray's answer to `welcome`. */
  helperInfoSchema.extend({ type: z.literal('hello') }).strict(),
  z
    .object({
      type: z.literal('rewrite.start'),
      id: idSchema,
      mode: z.enum(REWRITE_MODES),
      // Longer text gets TOO_LARGE (RWR-10, DSK-07), not a schema error.
      text: z
        .string()
        .min(1)
        .max(MAX_REWRITE_CHARS * 4),
      instruction: z.string().min(1).max(1_000).optional(),
      /** You chose "Rewrite anyway" over a soft budget cap (NET-07, DSK-20). */
      confirmOverBudget: z.boolean().optional(),
    })
    .strict(),
  z.object({ type: z.literal('rewrite.cancel'), id: idSchema }).strict(),
  /** "Open settings" in the helper: Options at the section that fixes it (DSK-19). */
  z.object({ type: z.literal('options.open'), section: z.enum(OPTIONS_SECTIONS) }).strict(),
]);
export type FromHelper = z.infer<typeof fromHelperSchema>;

/** From Nib to the helper. */
export const toHelperSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('welcome'),
      version: versionSchema,
      protocol: protocolSchema,
      browser: z.enum(['chrome', 'firefox']),
      /** The longest selection Nib rewrites (RWR-10). */
      maxChars: z.number().int().positive(),
      /** The modes, in the panel's order and words. */
      modes: z
        .array(z.object({ id: z.enum(REWRITE_MODES), label: z.string().min(1).max(40) }).strict())
        .min(1),
    })
    .strict(),
  z.object({ type: z.literal('rewrite.thinking'), id: idSchema }).strict(),
  z
    .object({
      type: z.literal('rewrite.progress'),
      id: idSchema,
      /** Characters so far: a count, never the text. */
      chars: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal('rewrite.done'),
      id: idSchema,
      /** The rewrite after the panel's clean-up (RWR-07). */
      text: z.string(),
      /** False: the rewrite is your text (DSK-16). */
      changed: z.boolean(),
      /** Cut off (`max_tokens`, RWR-13, DSK-17). */
      incomplete: z.boolean(),
      /** In the panel's words (DSK-18). */
      warnings: z.array(z.string().min(1).max(DESKTOP_MAX_WARNING_CHARS)).max(DESKTOP_MAX_WARNINGS),
    })
    .strict(),
  z
    .object({
      type: z.literal('rewrite.error'),
      id: idSchema,
      code: z.enum(ERROR_CODES),
      /** The extension's own words for the code (src/shared/errors.ts). */
      message: z.string().min(1).max(300),
      /** BUDGET_EXCEEDED with hard stop off: you may go over (NET-07). */
      canOverride: z.boolean().optional(),
      /** The Options section that fixes it, for "Open settings". */
      section: z.enum(OPTIONS_SECTIONS).optional(),
    })
    .strict(),
]);
export type ToHelper = z.infer<typeof toHelperSchema>;

/** The size of a message as the browser sends it: UTF-8 JSON. */
export function messageBytes(message: unknown): number {
  return new TextEncoder().encode(JSON.stringify(message)).length;
}
