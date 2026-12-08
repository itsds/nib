import { describe, expect, it, vi } from 'vitest';
import type { CheckRequest, RewriteEvent, RewriteRequest } from '../../../src/engine/engine';
import {
  MOCK_CALLS_KEY,
  MOCK_CHECKS_KEY,
  MOCK_SCENARIO_KEY,
  MockEngine,
  staticScenario,
  storageScenario,
} from '../../../src/engine/mock';
import { NibError } from '../../../src/shared/errors';
import type { Issue } from '../../../src/shared/messages';
import { memoryStorage } from '../../helpers/memory-storage';

const models = { check: 'claude-haiku-5-5', rewrite: 'claude-opus-5-5' };

const checkRequest: CheckRequest = {
  apiKey: 'sk-ant-test',
  model: 'claude-haiku-5-5',
  effort: 'low',
  dialect: 'en-US',
  formality: 'neutral',
  paragraphs: [{ id: 'p1', text: 'Their going home.' }],
  styleProfile: '',
  dictionary: [],
};

const rewriteRequest: RewriteRequest = {
  apiKey: 'sk-ant-test',
  model: 'claude-opus-5-5',
  effort: 'medium',
  mode: 'polish',
  text: 'Their going home.',
  dialect: 'en-US',
  styleProfile: '',
};

const issue: Issue = {
  paragraph_id: 'p1',
  original: 'Their',
  replacements: ["They're"],
  context_before: '',
  context_after: ' going',
  category: 'grammar',
  explanation: 'Use "they\'re" (they are) here.',
  confidence: 'high',
};

async function collect(events: AsyncIterable<RewriteEvent>): Promise<RewriteEvent[]> {
  const out: RewriteEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe('MockEngine.testKey', () => {
  it('by default accepts keys shaped like Anthropic keys and rejects others', async () => {
    const source = staticScenario();
    const engine = new MockEngine(source);
    expect(engine.kind).toBe('mock');
    expect(await engine.testKey({ apiKey: 'sk-ant-api03-x', models })).toEqual({
      ok: true,
      latencyMs: 0,
      usage: null,
    });
    expect(await engine.testKey({ apiKey: 'not-a-key', models })).toEqual({
      ok: false,
      code: 'BAD_KEY',
      field: null,
    });
    expect(source.calls.map((c) => c.method)).toEqual(['testKey', 'testKey']);
  });

  it('follows a scripted result', async () => {
    const billing = new MockEngine(staticScenario({ testKey: { ok: false, code: 'BILLING' } }));
    expect(await billing.testKey({ apiKey: 'sk-ant-x', models })).toEqual({
      ok: false,
      code: 'BILLING',
      field: null,
    });
    const model = new MockEngine(
      staticScenario({ testKey: { ok: false, code: 'BAD_MODEL', field: 'rewrite' } }),
    );
    expect(await model.testKey({ apiKey: 'x', models })).toMatchObject({ field: 'rewrite' });
    const ok = new MockEngine(staticScenario({ testKey: { ok: true } }));
    expect(await ok.testKey({ apiKey: 'anything', models })).toMatchObject({ ok: true });
  });

  it('an invalid scenario falls back to the defaults', async () => {
    const engine = new MockEngine(staticScenario({ delayMs: -5 }));
    expect(await engine.testKey({ apiKey: 'sk-ant-x', models })).toMatchObject({ ok: true });
  });

  it('waits for the scripted delay and can be aborted', async () => {
    vi.useFakeTimers();
    try {
      const engine = new MockEngine(staticScenario({ delayMs: 1_000 }));
      const pending = engine.testKey({ apiKey: 'sk-ant-x', models });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await pending).toEqual({ ok: true, latencyMs: 1_000, usage: null });

      const controller = new AbortController();
      const aborted = engine.testKey({ apiKey: 'sk-ant-x', models, signal: controller.signal });
      await vi.advanceTimersByTimeAsync(10);
      controller.abort();
      await expect(aborted).rejects.toEqual(new NibError('ABORTED'));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('MockEngine.check', () => {
  it('returns scripted issues', async () => {
    const engine = new MockEngine(staticScenario({ check: { issues: [issue] } }));
    const usage = { inTokens: 0, outTokens: 0, model: 'claude-haiku-5-5' };
    expect(await engine.check(checkRequest)).toEqual({
      issues: [issue],
      usage,
      billed: [usage],
      outcome: 'ok',
    });
    expect((await new MockEngine().check(checkRequest)).issues).toEqual([]);
  });

  it('an issue without a paragraph ID applies to every paragraph that contains it', async () => {
    const anywhere = { ...issue, paragraph_id: undefined };
    const engine = new MockEngine(staticScenario({ check: { issues: [anywhere] } }));
    const result = await engine.check({
      ...checkRequest,
      paragraphs: [
        { id: 'a', text: 'Their going home.' },
        { id: 'b', text: 'Nothing to see here.' },
        { id: 'c', text: 'And Their car.' },
      ],
    });
    expect(result.issues.map((i) => i.paragraph_id)).toEqual(['a', 'c']);
  });

  it('follows a scripted outcome, delay and token count', async () => {
    vi.useFakeTimers();
    try {
      const source = staticScenario({
        delayMs: 5,
        check: { issues: [issue], outcome: 'refusal', delayMs: 1_000, inTokens: 7, outTokens: 3 },
      });
      const pending = new MockEngine(source).check(checkRequest);
      await vi.advanceTimersByTimeAsync(999);
      let done = false;
      void pending.then(() => (done = true));
      await Promise.resolve();
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({
        issues: [],
        usage: { inTokens: 7, outTokens: 3, model: 'claude-haiku-5-5' },
        billed: [{ inTokens: 7, outTokens: 3, model: 'claude-haiku-5-5' }],
        outcome: 'refusal',
      });
      expect(source.calls.map(({ method, paragraphs }) => ({ method, paragraphs }))).toEqual([
        { method: 'check', paragraphs: 1 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws a scripted error', async () => {
    const engine = new MockEngine(staticScenario({ check: { error: 'RATE_LIMITED' } }));
    await expect(engine.check(checkRequest)).rejects.toEqual(new NibError('RATE_LIMITED'));
  });
});

describe('MockEngine.rewrite', () => {
  it('streams thinking, then the chunks, then done', async () => {
    const engine = new MockEngine(
      staticScenario({ rewrite: { chunks: ["They're ", 'going home.'] } }),
    );
    expect(await collect(engine.rewrite(rewriteRequest))).toEqual([
      { type: 'thinking' },
      { type: 'delta', text: "They're " },
      { type: 'delta', text: 'going home.' },
      {
        type: 'done',
        fullText: "They're going home.",
        usage: { inTokens: 0, outTokens: 0, model: 'claude-opus-5-5' },
        billed: [{ inTokens: 0, outTokens: 0, model: 'claude-opus-5-5' }],
        stopReason: 'end_turn',
      },
    ]);
  });

  it('reports a scripted stop reason and an empty default', async () => {
    const truncated = new MockEngine(
      staticScenario({ rewrite: { chunks: ['a'], stopReason: 'max_tokens' } }),
    );
    expect((await collect(truncated.rewrite(rewriteRequest))).at(-1)).toMatchObject({
      stopReason: 'max_tokens',
    });
    expect((await collect(new MockEngine().rewrite(rewriteRequest))).at(-1)).toMatchObject({
      fullText: '',
      stopReason: 'end_turn',
    });
  });

  it('throws a scripted error after the chunks', async () => {
    const engine = new MockEngine(
      staticScenario({ rewrite: { chunks: ['a'], error: 'OVERLOADED' } }),
    );
    await expect(collect(engine.rewrite(rewriteRequest))).rejects.toEqual(
      new NibError('OVERLOADED'),
    );
  });

  it('records an abort', async () => {
    const source = staticScenario({ rewrite: { chunks: ['a', 'b'] } });
    const controller = new AbortController();
    const events: RewriteEvent[] = [];
    const run = async () => {
      for await (const event of new MockEngine(source).rewrite({
        ...rewriteRequest,
        signal: controller.signal,
      })) {
        events.push(event);
        if (event.type === 'delta') controller.abort();
      }
    };
    await expect(run()).rejects.toEqual(new NibError('ABORTED'));
    expect(events.map((e) => e.type)).toEqual(['thinking', 'delta']);
    expect(source.calls.map((c) => c.method)).toEqual(['rewrite', 'rewrite.abort']);
  });

  it('passes other errors through without recording an abort', async () => {
    const source = staticScenario({ delayMs: 5, rewrite: { chunks: ['a'] } });
    const failing = { ...source, load: () => Promise.reject(new Error('boom')) };
    await expect(collect(new MockEngine(failing).rewrite(rewriteRequest))).rejects.toThrow('boom');
  });
});

describe('storageScenario', () => {
  it('reads the scenario from storage and records calls without any text', async () => {
    const mem = memoryStorage({ [MOCK_SCENARIO_KEY]: { testKey: { ok: false, code: 'OFFLINE' } } });
    let t = 0;
    const engine = new MockEngine(storageScenario(mem.area, () => ++t));
    expect(await engine.testKey({ apiKey: 'sk-ant-secret-value', models })).toMatchObject({
      code: 'OFFLINE',
    });
    expect(mem.data.get(MOCK_CALLS_KEY)).toEqual([{ method: 'testKey', at: 1 }]);
    expect(JSON.stringify([...mem.data.values()])).not.toContain('sk-ant-secret-value');
  });

  it('keeps at most 200 calls and survives a damaged log', async () => {
    const mem = memoryStorage({ [MOCK_CALLS_KEY]: 'damaged' });
    const source = storageScenario(mem.area, () => 0);
    for (let i = 0; i < 205; i++) await source.record('rewrite');
    expect(mem.data.get(MOCK_CALLS_KEY)).toHaveLength(200);
    expect(await source.load()).toMatchObject({ delayMs: 0 });
  });

  it('records live checks apart from other calls, with a count and no text', async () => {
    const mem = memoryStorage();
    const engine = new MockEngine(storageScenario(mem.area, () => 5));
    await engine.check(checkRequest);
    expect(mem.data.get(MOCK_CALLS_KEY)).toBeUndefined();
    expect(mem.data.get(MOCK_CHECKS_KEY)).toEqual([
      expect.objectContaining({ method: 'check', at: 5, paragraphs: 1 }),
    ]);
    expect(JSON.stringify(mem.data.get(MOCK_CHECKS_KEY))).not.toContain('Their');
  });

  it('records what a check was sent with, as switches and counts, never text', async () => {
    const source = staticScenario();
    await new MockEngine(source).check({
      ...checkRequest,
      dictionary: ['Kubernetes', 'Anthropic'],
      styleProfile: 'Short sentences.',
    });
    expect(source.calls[0]).toEqual({
      method: 'check',
      at: expect.any(Number) as number,
      paragraphs: 1,
      model: checkRequest.model,
      effort: checkRequest.effort,
      dialect: checkRequest.dialect,
      formality: checkRequest.formality,
      dictionaryWords: 2,
      styleChars: 16,
    });
    expect(JSON.stringify(source.calls)).not.toMatch(/Kubernetes|Short|Their/);
  });

  it('TIM-09: records a cancelled check in the check log', async () => {
    const mem = memoryStorage({ [MOCK_SCENARIO_KEY]: { check: { delayMs: 1_000 } } });
    const engine = new MockEngine(storageScenario(mem.area, () => 5));
    const controller = new AbortController();
    const running = engine.check({ ...checkRequest, signal: controller.signal });
    await vi.waitFor(() => expect(mem.data.get(MOCK_CHECKS_KEY)).toHaveLength(1));
    controller.abort();
    await expect(running).rejects.toEqual(new NibError('ABORTED'));
    expect((mem.data.get(MOCK_CHECKS_KEY) as { method: string }[]).map((c) => c.method)).toEqual([
      'check',
      'check.abort',
    ]);
    expect(mem.data.get(MOCK_CALLS_KEY)).toBeUndefined();
  });

  it('TIM-09: a check cancelled before its wait began is still recorded as cancelled', async () => {
    const mem = memoryStorage({ [MOCK_SCENARIO_KEY]: { check: { delayMs: 1_000 } } });
    const engine = new MockEngine(storageScenario(mem.area, () => 5));
    const controller = new AbortController();
    controller.abort();
    await expect(engine.check({ ...checkRequest, signal: controller.signal })).rejects.toEqual(
      new NibError('ABORTED'),
    );
    expect((mem.data.get(MOCK_CHECKS_KEY) as { method: string }[]).map((c) => c.method)).toEqual([
      'check',
      'check.abort',
    ]);
  });

  it('uses chrome.storage.local by default', async () => {
    const source = storageScenario();
    await source.record('check');
    expect(await source.load()).toMatchObject({ delayMs: 0 });
  });
});
