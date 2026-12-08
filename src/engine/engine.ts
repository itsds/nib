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
  paragraphs: { id: string; text: string }[];
  styleProfile: string;
  dictionary: string[];
  signal?: AbortSignal;
}

export interface CheckResult {
  issues: Issue[];
  usage: Usage;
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

export interface Engine {
  readonly kind: 'claude' | 'mock';
  /** A tiny request that proves the key, the account's billing state and the model IDs. */
  testKey(request: TestKeyRequest): Promise<TestKeyResult>;
  /** Live check (Phase 3). Throws a NibError on failure. */
  check(request: CheckRequest): Promise<CheckResult>;
  /** Streaming rewrite (Phase 1). Throws a NibError on failure. */
  rewrite(request: RewriteRequest): AsyncIterable<RewriteEvent>;
}
