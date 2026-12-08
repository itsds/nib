import Anthropic from '@anthropic-ai/sdk';
import {
  CHECK_TIMEOUT_MS,
  REWRITE_IDLE_TIMEOUT_MS,
  REWRITE_TIMEOUT_MS,
  TEST_KEY_TIMEOUT_MS,
} from '../shared/constants';
import { NibError, type ModelField } from '../shared/errors';
import type { Usage } from '../shared/messages';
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
import { CHECK_MAX_TOKENS, buildCheckPrompt } from './prompts/check';
import { buildRewritePrompt, rewriteMaxTokens } from './prompts/rewrite';
import { CHECK_OUTPUT_FORMAT, parseCheckOutput } from './schemas';

/**
 * Models that take server-side refusal fallbacks with `fallbacks: "default"`
 * (claude-api skill, "Refusal fallbacks"). Claude Haiku 5.5 has none.
 */
export const FALLBACK_MODELS: ReadonlySet<string> = new Set([
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-fable-5-2',
  'claude-fable-5-1',
]);
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** All input tokens of an attempt, cached or not. */
function inputTokens(usage: {
  input_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}): number {
  return (
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0)
  );
}

/** One entry per billed attempt (a declined attempt and its fallback), each with its model. */
function billedAttempts(message: Anthropic.Beta.BetaMessage): Usage[] {
  const attempts: Usage[] = [];
  for (const entry of message.usage.iterations ?? []) {
    if (entry.type === 'message' || entry.type === 'fallback_message') {
      attempts.push({
        inTokens: inputTokens(entry),
        outTokens: entry.output_tokens,
        model: entry.model ?? message.model,
      });
    }
  }
  if (attempts.length > 0) return attempts;
  return [
    {
      inTokens: inputTokens(message.usage),
      outTokens: message.usage.output_tokens,
      model: message.model,
    },
  ];
}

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

  /**
   * A live check (PLAN 3.7): one non-streaming request with a structured
   * output (D-07), effort from settings (`low` by default), 2,048 max tokens,
   * a 15 s timeout and one SDK retry. Paragraph IDs are sent as short `p1`,
   * `p2`… and mapped back, so the model never copies Nib's long IDs.
   *
   * The stop reason is read before the content: a refusal gives no issues and
   * no retry (LLM-08); max_tokens gives `truncated` for the caller to split
   * the batch. Invalid JSON gives `invalid`, never a throw (LLM-07). Throws a
   * NibError only when no answer came back (OFFLINE, ABORTED, TIMEOUT,
   * RATE_LIMITED…).
   */
  async check(request: CheckRequest): Promise<CheckResult> {
    if (!this.#isOnline()) throw new NibError('OFFLINE');
    const shortIds = request.paragraphs.map((_, i) => `p${i + 1}`);
    const prompt = buildCheckPrompt({
      dialect: request.dialect,
      formality: request.formality,
      paragraphs: request.paragraphs.map((p, i) => ({
        id: shortIds[i] as string,
        text: p.text,
        contextBefore: p.contextBefore,
      })),
      styleProfile: request.styleProfile,
      dictionary: request.dictionary,
    });
    const client = this.#client(request.apiKey, CHECK_TIMEOUT_MS, 1);
    const fallbacks = FALLBACK_MODELS.has(request.model)
      ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const }
      : {};
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await client.beta.messages.create(
        {
          model: request.model,
          max_tokens: CHECK_MAX_TOKENS,
          system: prompt.system,
          messages: [{ role: 'user', content: prompt.user }],
          output_config: { effort: request.effort, format: CHECK_OUTPUT_FORMAT },
          ...(request.thinking === 'off' ? { thinking: { type: 'disabled' as const } } : {}),
          ...fallbacks,
        },
        request.signal ? { signal: request.signal } : undefined,
      );
    } catch (error) {
      throw new NibError(toErrorCode(error, this.#isOnline()));
    }
    const usage: Usage = {
      inTokens: inputTokens(message.usage),
      outTokens: message.usage.output_tokens,
      model: message.model,
    };
    const billed = billedAttempts(message);
    // stop_reason before content (CLAUDE.md).
    if (message.stop_reason === 'refusal') return { issues: [], usage, billed, outcome: 'refusal' };
    if (message.stop_reason === 'max_tokens') {
      return { issues: [], usage, billed, outcome: 'truncated' };
    }
    const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    const parsed = parseCheckOutput(text);
    if (parsed === null) return { issues: [], usage, billed, outcome: 'invalid' };
    const idOf = new Map(shortIds.map((short, i) => [short, request.paragraphs[i]?.id as string]));
    const issues = parsed.flatMap((issue) => {
      const id = idOf.get(issue.paragraph_id);
      // An issue for a paragraph that wasn't sent is dropped.
      return id === undefined ? [] : [{ ...issue, paragraph_id: id }];
    });
    return { issues, usage, billed, outcome: 'ok' };
  }

  /**
   * Streams a rewrite (PLAN 3.7). Effort comes from settings ("Fix only" uses
   * `low`); thinking stays adaptive (omitted, so every model accepts the
   * request). Opus 5.5 and the other models in FALLBACK_MODELS get
   * server-side refusal fallbacks. Throws a NibError on failure: ABORTED when
   * `signal` fires, TIMEOUT after 90 s in total or 30 s without new text,
   * REFUSED when every model declined.
   */
  async *rewrite(request: RewriteRequest): AsyncGenerator<RewriteEvent> {
    if (!this.#isOnline()) throw new NibError('OFFLINE');
    const controller = new AbortController();
    let timedOut = false;
    let finished = false;
    const timeOut = () => {
      timedOut = true;
      controller.abort();
    };
    const onAbort = () => controller.abort();
    if (request.signal?.aborted) controller.abort();
    request.signal?.addEventListener('abort', onAbort, { once: true });
    const total = setTimeout(timeOut, REWRITE_TIMEOUT_MS);
    let idle: ReturnType<typeof setTimeout> | undefined;

    const prompt = buildRewritePrompt(request);
    const client = this.#client(request.apiKey, REWRITE_TIMEOUT_MS, 2);
    const fallbacks = FALLBACK_MODELS.has(request.model)
      ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const }
      : {};
    try {
      const stream = client.beta.messages.stream(
        {
          model: request.model,
          max_tokens: rewriteMaxTokens(request.text),
          system: prompt.system,
          messages: [{ role: 'user', content: prompt.user }],
          output_config: { effort: request.mode === 'fix' ? 'low' : request.effort },
          ...fallbacks,
        },
        { signal: controller.signal },
      );
      let streaming = false;
      for await (const event of stream) {
        if (
          !streaming &&
          event.type === 'content_block_start' &&
          event.content_block.type === 'thinking'
        ) {
          yield { type: 'thinking' };
        } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          // The idle timer starts with the first text: thinking may pause the stream longer.
          streaming = true;
          clearTimeout(idle);
          idle = setTimeout(timeOut, REWRITE_IDLE_TIMEOUT_MS);
          yield { type: 'delta', text: event.delta.text };
        }
      }
      const message = await stream.finalMessage();
      finished = true;
      // stop_reason before content: a refusal's partial output is discarded (RWR-12).
      if (message.stop_reason === 'refusal') throw new NibError('REFUSED');
      const fullText = message.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('');
      const billed = billedAttempts(message);
      yield {
        type: 'done',
        fullText,
        usage: {
          inTokens: inputTokens(message.usage),
          outTokens: message.usage.output_tokens,
          model: message.model,
        },
        billed,
        stopReason: message.stop_reason,
      };
    } catch (error) {
      if (error instanceof NibError) throw error;
      if (timedOut) throw new NibError('TIMEOUT');
      throw new NibError(toErrorCode(error, this.#isOnline()));
    } finally {
      clearTimeout(total);
      clearTimeout(idle);
      request.signal?.removeEventListener('abort', onAbort);
      // The caller stopped reading early: close the request so it costs nothing more.
      if (!finished) controller.abort();
    }
  }
}
