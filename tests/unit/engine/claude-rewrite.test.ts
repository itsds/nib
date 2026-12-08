import { afterEach, describe, expect, it, vi } from 'vitest';
import { REWRITE_IDLE_TIMEOUT_MS, REWRITE_TIMEOUT_MS } from '../../../src/shared/constants';
import { FALLBACK_BETA, ClaudeEngine } from '../../../src/engine/claude';
import type { RewriteEvent, RewriteRequest } from '../../../src/engine/engine';
import { rewriteMaxTokens } from '../../../src/engine/prompts/rewrite';
import { NibError } from '../../../src/shared/errors';
import { fakeFetch, json, messageEvents, sse, type SseEvent } from '../../helpers/fake-fetch';

const KEY = 'sk-ant-api03-test-key';

function request(overrides: Partial<RewriteRequest> = {}): RewriteRequest {
  return {
    apiKey: KEY,
    model: 'claude-opus-5-5',
    effort: 'medium',
    mode: 'polish',
    text: 'i has a apple. Their going to the park at 5 pm.',
    dialect: 'en-US',
    styleProfile: '',
    ...overrides,
  };
}

async function collect(events: AsyncIterable<RewriteEvent>): Promise<RewriteEvent[]> {
  const out: RewriteEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

async function failure(events: AsyncIterable<RewriteEvent>): Promise<string> {
  try {
    await collect(events);
  } catch (error) {
    if (error instanceof NibError) return error.code;
    throw error;
  }
  throw new Error('expected the rewrite to fail');
}

/** No SDK retry waits longer than a millisecond in these tests. */
function fastError(status: number, type: string): Response {
  return json(
    status,
    { type: 'error', error: { type, message: 'test' }, request_id: 'req_test' },
    { 'retry-after-ms': '1' },
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ClaudeEngine.rewrite', () => {
  it('RWR-02: streams "thinking", then the text, then done with the usage', async () => {
    const fetch = fakeFetch((call) =>
      sse(
        messageEvents({ chunks: ["I have an apple. They're ", 'going to the park at 5 pm.'] }),
        call.signal,
      ),
    );
    const events = await collect(new ClaudeEngine({ fetch }).rewrite(request()));
    expect(events).toEqual([
      { type: 'thinking' },
      { type: 'delta', text: "I have an apple. They're " },
      { type: 'delta', text: 'going to the park at 5 pm.' },
      {
        type: 'done',
        fullText: "I have an apple. They're going to the park at 5 pm.",
        usage: { inTokens: 100, outTokens: 50, model: 'claude-opus-5-5' },
        billed: [{ inTokens: 100, outTokens: 50, model: 'claude-opus-5-5' }],
        stopReason: 'end_turn',
      },
    ]);
  });

  it('follows the API rules: model and effort from settings, refusal fallbacks on Opus 5.5, no sampling parameters, no prefill', async () => {
    const fetch = fakeFetch((call) => sse(messageEvents({ chunks: ['Hi.'] }), call.signal));
    const text = 'Hello there, how are you today?';
    await collect(new ClaudeEngine({ fetch }).rewrite(request({ text, effort: 'high' })));
    const [call] = fetch.calls;
    const body = call?.body ?? {};
    expect(new URL(call?.url ?? '').pathname).toBe('/v1/messages');
    expect(body.model).toBe('claude-opus-5-5');
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(rewriteMaxTokens(text));
    expect(body.output_config).toEqual({ effort: 'high' });
    expect(body.fallbacks).toBe('default');
    expect(call?.headers.get('anthropic-beta')).toContain(FALLBACK_BETA);
    for (const banned of ['temperature', 'top_p', 'top_k', 'thinking', 'betas']) {
      expect(body).not.toHaveProperty(banned);
    }
    const messages = body.messages as { role: string; content: string }[];
    expect(messages).toHaveLength(1);
    expect(messages[0]?.role).toBe('user');
    expect(messages[0]?.content).toContain(text);
    expect(typeof body.system).toBe('string');
    expect(JSON.stringify(body)).not.toContain(KEY);
  });

  it('PRV-08: a rewrite sends the text you chose, your instruction and style profile, and nothing else of yours', async () => {
    const fetch = fakeFetch((call) => sse(messageEvents({ chunks: ['Hi.'] }), call.signal));
    const text = 'Can we move the meeting to Friday?';
    await collect(
      new ClaudeEngine({ fetch }).rewrite(
        request({
          text,
          mode: 'custom',
          instruction: 'Make it sound warmer',
          styleProfile: 'Short sentences.',
        }),
      ),
    );
    const body = fetch.calls[0]?.body ?? {};
    expect(Object.keys(body).sort()).toEqual([
      'fallbacks',
      'max_tokens',
      'messages',
      'model',
      'output_config',
      'stream',
      'system',
    ]);
    const sent = JSON.stringify(body);
    for (const part of [text, 'Make it sound warmer', 'Short sentences.']) {
      expect(sent).toContain(part);
    }
    expect(sent).not.toContain(KEY);
  });

  it('"Fix only" runs at low effort', async () => {
    const fetch = fakeFetch((call) => sse(messageEvents({ chunks: ['x'] }), call.signal));
    await collect(new ClaudeEngine({ fetch }).rewrite(request({ mode: 'fix', effort: 'high' })));
    expect(fetch.calls[0]?.body?.output_config).toEqual({ effort: 'low' });
  });

  it('models without server-side fallbacks (Haiku 5.5) get no fallback parameter or beta header', async () => {
    const fetch = fakeFetch((call) =>
      sse(messageEvents({ model: 'claude-haiku-5-5', chunks: ['x'] }), call.signal),
    );
    await collect(new ClaudeEngine({ fetch }).rewrite(request({ model: 'claude-haiku-5-5' })));
    expect(fetch.calls[0]?.body).not.toHaveProperty('fallbacks');
    expect(fetch.calls[0]?.headers.get('anthropic-beta') ?? '').not.toContain(FALLBACK_BETA);
  });

  it('RWR-12: a refusal, even after partial text, fails with REFUSED and no text', async () => {
    const fetch = fakeFetch((call) =>
      sse(messageEvents({ chunks: ['Partial'], stopReason: 'refusal' }), call.signal),
    );
    expect(await failure(new ClaudeEngine({ fetch }).rewrite(request()))).toBe('REFUSED');
  });

  it('RWR-12: an empty answer is reported as done with empty text', async () => {
    const fetch = fakeFetch((call) => sse(messageEvents({ chunks: [] }), call.signal));
    const events = await collect(new ClaudeEngine({ fetch }).rewrite(request()));
    expect(events.at(-1)).toMatchObject({ type: 'done', fullText: '' });
  });

  it('RWR-13: a cut-off answer (max_tokens) is done with its stop reason, for the panel to mark Incomplete', async () => {
    const fetch = fakeFetch((call) =>
      sse(messageEvents({ chunks: ['Half of it'], stopReason: 'max_tokens' }), call.signal),
    );
    const events = await collect(new ClaudeEngine({ fetch }).rewrite(request()));
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      fullText: 'Half of it',
      stopReason: 'max_tokens',
    });
  });

  it('a refusal served by the fallback model is text like any other, and each attempt is billed at its own model', async () => {
    const fetch = fakeFetch((call) =>
      sse(
        messageEvents({
          model: 'claude-opus-5',
          thinking: false,
          before: [
            {
              type: 'fallback',
              from: { model: 'claude-opus-5-5' },
              to: { model: 'claude-opus-5' },
              trigger: { type: 'refusal' },
            },
          ],
          chunks: ['Rewritten.'],
          iterations: [
            { type: 'message', model: 'claude-opus-5-5', input_tokens: 90, output_tokens: 0 },
            {
              type: 'fallback_message',
              model: 'claude-opus-5',
              input_tokens: 90,
              output_tokens: 12,
            },
          ],
          outTokens: 12,
        }),
        call.signal,
      ),
    );
    const events = await collect(new ClaudeEngine({ fetch }).rewrite(request()));
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      fullText: 'Rewritten.',
      billed: [
        { inTokens: 90, outTokens: 0, model: 'claude-opus-5-5' },
        { inTokens: 90, outTokens: 12, model: 'claude-opus-5' },
      ],
    });
  });

  it('RWR-03: cancelling aborts the request (no further cost) and fails with ABORTED', async () => {
    const fetch = fakeFetch((call) =>
      sse(messageEvents({ chunks: ['a', 'b', 'c'] }), call.signal, { delayMs: 5, hangAfter: 6 }),
    );
    const controller = new AbortController();
    const stream = new ClaudeEngine({ fetch }).rewrite(request({ signal: controller.signal }));
    const seen: RewriteEvent[] = [];
    const run = (async () => {
      for await (const event of stream) {
        seen.push(event);
        if (event.type === 'delta') controller.abort();
      }
    })();
    await expect(run).rejects.toMatchObject({ code: 'ABORTED' });
    expect(fetch.calls[0]?.signal?.aborted).toBe(true);
    expect(seen.filter((e) => e.type === 'delta')).toHaveLength(1);
  });

  it('an already-cancelled request never streams', async () => {
    const fetch = fakeFetch((call) => sse(messageEvents({ chunks: ['a'] }), call.signal));
    const controller = new AbortController();
    controller.abort();
    expect(
      await failure(new ClaudeEngine({ fetch }).rewrite(request({ signal: controller.signal }))),
    ).toBe('ABORTED');
  });

  it('a reader that stops early closes the request', async () => {
    const fetch = fakeFetch((call) =>
      sse(messageEvents({ chunks: ['a', 'b', 'c'] }), call.signal, { delayMs: 1 }),
    );
    for await (const event of new ClaudeEngine({ fetch }).rewrite(request())) {
      if (event.type === 'delta') break;
    }
    expect(fetch.calls[0]?.signal?.aborted).toBe(true);
  });

  it('NET-06: no answer within 90 s fails with TIMEOUT', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetch = fakeFetch((call) =>
      sse(messageEvents({ chunks: ['a'] }), call.signal, { hangAfter: 2 }),
    );
    const result = failure(new ClaudeEngine({ fetch }).rewrite(request()));
    await vi.advanceTimersByTimeAsync(REWRITE_IDLE_TIMEOUT_MS + 1_000);
    // Thinking may pause the stream longer than the idle limit before the first text.
    expect(fetch.calls[0]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(REWRITE_TIMEOUT_MS);
    expect(await result).toBe('TIMEOUT');
  });

  it('NET-06: 30 s without new text after it started fails with TIMEOUT', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const events = messageEvents({ chunks: ['a', 'b'] });
    const firstDelta = events.findIndex((e) => e.type === 'content_block_delta' && isText(e));
    const fetch = fakeFetch((call) => sse(events, call.signal, { hangAfter: firstDelta + 1 }));
    const result = failure(new ClaudeEngine({ fetch }).rewrite(request()));
    await vi.advanceTimersByTimeAsync(REWRITE_IDLE_TIMEOUT_MS + 10);
    expect(await result).toBe('TIMEOUT');
  });

  it('NET-03: a 429 is retried after retry-after; the next answer streams', async () => {
    let n = 0;
    const fetch = fakeFetch((call) =>
      ++n === 1
        ? fastError(429, 'rate_limit_error')
        : sse(messageEvents({ chunks: ['ok'] }), call.signal),
    );
    const events = await collect(new ClaudeEngine({ fetch }).rewrite(request()));
    expect(fetch.calls).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: 'done', fullText: 'ok' });
  });

  it('NET-03: still rate limited after the SDK retries fails with RATE_LIMITED (3 requests, no storm)', async () => {
    const fetch = fakeFetch(() => fastError(429, 'rate_limit_error'));
    expect(await failure(new ClaudeEngine({ fetch }).rewrite(request()))).toBe('RATE_LIMITED');
    expect(fetch.calls).toHaveLength(3);
  });

  it('NET-04: overloaded (529) and 5xx errors are retried by the SDK, then fail visibly', async () => {
    const overloaded = fakeFetch(() => fastError(529, 'overloaded_error'));
    expect(await failure(new ClaudeEngine({ fetch: overloaded }).rewrite(request()))).toBe(
      'OVERLOADED',
    );
    expect(overloaded.calls).toHaveLength(3);
    const server = fakeFetch(() => fastError(500, 'api_error'));
    expect(await failure(new ClaudeEngine({ fetch: server }).rewrite(request()))).toBe(
      'OVERLOADED',
    );
  });

  it('NET-04: an error event inside the stream maps to its code', async () => {
    const events: SseEvent[] = [
      ...messageEvents({ chunks: ['a'] }).slice(0, 4),
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    ];
    const fetch = fakeFetch((call) => sse(events, call.signal));
    expect(await failure(new ClaudeEngine({ fetch }).rewrite(request()))).toBe('OVERLOADED');
  });

  it('NET-02: a rejected key fails with BAD_KEY and is not retried', async () => {
    const fetch = fakeFetch(() => fastError(401, 'authentication_error'));
    expect(await failure(new ClaudeEngine({ fetch }).rewrite(request()))).toBe('BAD_KEY');
    expect(fetch.calls).toHaveLength(1);
  });

  it('NET-09: a request the API finds too large (413) fails once with TOO_LARGE, not retried', async () => {
    const fetch = fakeFetch(() => fastError(413, 'request_too_large'));
    expect(await failure(new ClaudeEngine({ fetch }).rewrite(request()))).toBe('TOO_LARGE');
    expect(fetch.calls).toHaveLength(1);
  });

  it('NET-05: offline sends nothing', async () => {
    const fetch = fakeFetch(() => fastError(500, 'api_error'));
    const engine = new ClaudeEngine({ fetch, isOnline: () => false });
    expect(await failure(engine.rewrite(request()))).toBe('OFFLINE');
    expect(fetch.calls).toHaveLength(0);
  });
});

function isText(event: SseEvent): boolean {
  const delta = (event as { delta?: { type?: string } }).delta;
  return delta?.type === 'text_delta';
}
