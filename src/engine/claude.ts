import Anthropic from '@anthropic-ai/sdk';
import { TEST_KEY_TIMEOUT_MS } from '../shared/constants';
import type { ModelField } from '../shared/errors';
import type {
  CheckRequest,
  CheckResult,
  Engine,
  RewriteEvent,
  RewriteRequest,
  TestKeyRequest,
  TestKeyResult,
} from './engine';
import { toErrorCode } from './errors';

export interface ClaudeEngineOptions {
  /** Injected in unit tests so no request leaves the machine. */
  fetch?: typeof fetch;
  isOnline?: () => boolean;
  now?: () => number;
}

/**
 * The real engine. Runs only in the background service worker: the API key
 * never reaches a page (docs/PLAN.md, D-05 and section 3.10).
 *
 * Rules from CLAUDE.md: models come from settings; never send temperature,
 * top_p or top_k; no assistant prefill; check stop_reason before reading
 * content.
 */
export class ClaudeEngine implements Engine {
  readonly kind = 'claude';
  readonly #fetch: typeof fetch | undefined;
  readonly #isOnline: () => boolean;
  readonly #now: () => number;

  constructor(options: ClaudeEngineOptions = {}) {
    this.#fetch = options.fetch;
    this.#isOnline = options.isOnline ?? (() => globalThis.navigator?.onLine ?? true);
    this.#now = options.now ?? (() => performance.now());
  }

  #client(apiKey: string, timeoutMs: number, maxRetries: number): Anthropic {
    return new Anthropic({
      apiKey,
      // The service worker counts as a browser environment. The key stays in
      // the background; pages and content scripts never see it.
      dangerouslyAllowBrowser: true,
      timeout: timeoutMs,
      maxRetries,
      ...(this.#fetch ? { fetch: this.#fetch } : {}),
    });
  }

  async testKey({ apiKey, models, signal }: TestKeyRequest): Promise<TestKeyResult> {
    const client = this.#client(apiKey, TEST_KEY_TIMEOUT_MS, 0);
    const started = this.#now();
    let field: ModelField = 'check';
    try {
      // The smallest useful request, on the check model: it proves the key,
      // the account's billing state and the check model ID in one call.
      // Thinking and effort stay at the model's defaults so any model ID you
      // choose accepts the request.
      const response = await client.messages.create(
        {
          model: models.check,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Reply with the word OK.' }],
        },
        signal ? { signal } : undefined,
      );
      // The content is not read: any successful response proves the key works,
      // whatever its stop_reason (even a refusal or max_tokens).
      if (models.rewrite !== models.check) {
        field = 'rewrite';
        // Free lookup: confirms the rewrite model ID exists for this account (LLM-09).
        await client.models.retrieve(models.rewrite, null, signal ? { signal } : undefined);
      }
      return {
        ok: true,
        latencyMs: Math.max(0, Math.round(this.#now() - started)),
        usage: {
          inTokens: response.usage.input_tokens,
          outTokens: response.usage.output_tokens,
          model: models.check,
        },
      };
    } catch (error) {
      const code = toErrorCode(error, this.#isOnline());
      return { ok: false, code, field: code === 'BAD_MODEL' ? field : null };
    }
  }

  check(_request: CheckRequest): Promise<CheckResult> {
    return Promise.reject(new Error('ClaudeEngine.check() is built in Phase 3.'));
  }

  rewrite(_request: RewriteRequest): AsyncIterable<RewriteEvent> {
    return {
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(new Error('ClaudeEngine.rewrite() is built in Phase 1.')),
      }),
    };
  }
}
