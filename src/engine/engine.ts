import type { ErrorCode, ModelField } from '../shared/errors';
import type { Issue, RewriteMode, Usage } from '../shared/messages';
import type { Dialect, Formality, Settings } from '../shared/settings';

/**
 * The engine contract (docs/PLAN.md section 3.7). The background calls an
 * Engine; it never calls the SDK directly. ClaudeEngine is the real one,
 * MockEngine is deterministic and costs nothing (E2E tests).
 */

export type Models = Settings['models'];

export interface TestKeyRequest {
  apiKey: string;
  models: Models;
  signal?: AbortSignal;
}

export type TestKeyResult =
  | { ok: true; latencyMs: number; usage: Usage | null }
  | { ok: false; code: ErrorCode; field: ModelField | null };

export interface CheckRequest {
  apiKey: string;
  model: string;
  effort: Settings['effort']['check'];
  dialect: Dialect;
  formality: Formality;
  /** Units of text to check (PLAN 3.3, step 4). A split part of a long paragraph carries the text before it. */
  paragraphs: { id: string; text: string; contextBefore?: string | undefined }[];
  styleProfile: string;
  dictionary: readonly string[];
  /**
   * The eval compares thinking off with adaptive thinking (PLAN 3.7). Live
   * checks leave it out: thinking stays at the model's default.
   */
  thinking?: 'off';
  signal?: AbortSignal;
}

/**
 * How a check ended. Only `ok` has issues. `refusal` (LLM-08): the model
 * declined; no retry. `truncated`: the answer hit max_tokens; the caller may
 * split the batch and retry once. `invalid` (LLM-07): the answer didn't
 * parse or validate.
 */
export type CheckOutcome = 'ok' | 'refusal' | 'truncated' | 'invalid';

export interface CheckResult {
  /** Validated issues, each with the `paragraph_id` of a paragraph that was sent. */
  issues: Issue[];
  usage: Usage;
  /** Every billed attempt, each with its own model (a refusal fallback runs a second model). */
  billed: Usage[];
  outcome: CheckOutcome;
}

export interface RewriteRequest {
  apiKey: string;
  model: string;
  effort: Settings['effort']['rewrite'];
  mode: RewriteMode;
  text: string;
  instruction?: string | undefined;
  dialect: Dialect;
  styleProfile: string;
  signal?: AbortSignal;
}

export type RewriteEvent =
  | { type: 'thinking' }
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      fullText: string;
      /** Tokens of the attempt that produced the text, and the model that ran it. */
      usage: Usage;
      /**
       * Every billed attempt, each with its own model: a refusal fallback runs a
       * second model in the same request. The budget prices each one.
       */
      billed: Usage[];
      stopReason: string | null;
    };

/**
 * A live check by a LanguageTool server (Phase 6c): no key, no model, no
 * style profile; nothing is billed. The dictionary isn't sent: the issue
 * pipeline applies it to LanguageTool's issues as it does to Claude's.
 */
export interface ServerCheckRequest {
  /** The server's base address, normalised (src/shared/engine-settings.ts). */
  serverUrl: string;
  dialect: Dialect;
  formality: Formality;
  paragraphs: CheckRequest['paragraphs'];
  signal?: AbortSignal;
}

export type ServerTestResult =
  { ok: true; latencyMs: number; version: string } | { ok: false; code: ErrorCode };

/**
 * A live-check engine that runs on a server you choose instead of Claude
 * (Phase 6c, D-05 as changed). It answers like Engine.check, with issues in
 * the same shape, so the same issue pipeline turns them into underlines.
 * It never rewrites: rewrites always use Claude.
 */
export interface CheckServer {
  readonly kind: 'languagetool';
  /** Options → Test connection: a fixed sentence, never your text. */
  test(serverUrl: string, signal?: AbortSignal): Promise<ServerTestResult>;
  /** Throws a NibError when no usable answer came back. */
  check(request: ServerCheckRequest): Promise<CheckResult>;
}

export interface Engine {
  readonly kind: 'claude' | 'mock';
  /** A tiny request that proves the key, the account's billing state and the model IDs. */
  testKey(request: TestKeyRequest): Promise<TestKeyResult>;
  /** Live check (Phase 3). Throws a NibError when no answer came back; see CheckOutcome otherwise. */
  check(request: CheckRequest): Promise<CheckResult>;
  /** Streaming rewrite (Phase 1). Throws a NibError on failure. */
  rewrite(request: RewriteRequest): AsyncIterable<RewriteEvent>;
}
