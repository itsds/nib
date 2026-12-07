import { describe, expect, it } from 'vitest';
import { ClaudeEngine } from '../../../src/engine/claude';
import { apiError, fakeFetch, okMessage, okModel } from '../../helpers/fake-fetch';

const KEY = 'sk-ant-api03-test-key';
const models = { check: 'claude-haiku-5-5', rewrite: 'claude-opus-5-5' };

describe('ClaudeEngine.testKey', () => {
  it('sends one tiny message on the check model, then looks up the rewrite model', async () => {
    let t = 1000;
    const fetch = fakeFetch((call) =>
      call.url.includes('/v1/models/') ? okModel(models.rewrite) : okMessage(),
    );
    const engine = new ClaudeEngine({ fetch, isOnline: () => true, now: () => (t += 50) });
    expect(await engine.testKey({ apiKey: KEY, models })).toEqual({
      ok: true,
      latencyMs: 50,
      usage: { inTokens: 14, outTokens: 2, model: 'claude-haiku-5-5' },
    });
    expect(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      'POST /v1/messages',
      'GET /v1/models/claude-opus-5-5',
    ]);
  });

  it('follows the API rules in CLAUDE.md: no sampling parameters, no prefill, key only in the header', async () => {
    const fetch = fakeFetch(() => okMessage());
    await new ClaudeEngine({ fetch }).testKey({
      apiKey: KEY,
      models: { check: 'claude-haiku-5-5', rewrite: 'claude-haiku-5-5' },
    });
    const [call] = fetch.calls;
    const body = call?.body ?? {};
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBeLessThanOrEqual(32);
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('top_p');
    expect(body).not.toHaveProperty('top_k');
    const messages = body.messages as { role: string }[];
    expect(messages.at(-1)?.role).toBe('user');
    // The SDK sends the key in a header (Authorization: Bearer in this SDK version).
    const authHeader = call?.headers.get('x-api-key') ?? call?.headers.get('authorization');
    expect(authHeader?.endsWith(KEY)).toBe(true);
    expect(call?.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(fetch.calls).toHaveLength(1);
  });

  it('LLM-09: names the check model when it is not found', async () => {
    const fetch = fakeFetch(() => apiError(404, 'not_found_error'));
    expect(await new ClaudeEngine({ fetch }).testKey({ apiKey: KEY, models })).toEqual({
      ok: false,
      code: 'BAD_MODEL',
      field: 'check',
    });
  });

  it('LLM-09: names the rewrite model when only it is not found', async () => {
    const fetch = fakeFetch((call) =>
      call.url.includes('/v1/models/') ? apiError(404, 'not_found_error') : okMessage(),
    );
    expect(await new ClaudeEngine({ fetch }).testKey({ apiKey: KEY, models })).toEqual({
      ok: false,
      code: 'BAD_MODEL',
      field: 'rewrite',
    });
  });

  it('NET-02: a rejected key has no model field', async () => {
    const fetch = fakeFetch(() => apiError(401, 'authentication_error'));
    expect(await new ClaudeEngine({ fetch }).testKey({ apiKey: KEY, models })).toEqual({
      ok: false,
      code: 'BAD_KEY',
      field: null,
    });
  });

  it('makes no retries for the test (one click, one request)', async () => {
    const fetch = fakeFetch(() => apiError(529, 'overloaded_error'));
    await new ClaudeEngine({ fetch }).testKey({ apiKey: KEY, models });
    expect(fetch.calls).toHaveLength(1);
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = fakeFetch(() => okMessage());
    const result = await new ClaudeEngine({ fetch }).testKey({
      apiKey: KEY,
      models,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, code: 'ABORTED', field: null });
  });

  it('check and rewrite are not built yet (Phases 3 and 1)', async () => {
    const engine = new ClaudeEngine();
    expect(engine.kind).toBe('claude');
    await expect(engine.check({} as never)).rejects.toThrow('Phase 3');
    const iterator = engine.rewrite({} as never)[Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toThrow('Phase 1');
  });
});
