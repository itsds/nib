import { z } from 'zod';
import { NibError } from '../shared/errors';
import { errorCodeSchema, issueSchema } from '../shared/messages';
import { type KeyValueArea, localArea } from '../shared/storage';
import type {
  CheckRequest,
  CheckResult,
  Engine,
  RewriteEvent,
  RewriteRequest,
  TestKeyRequest,
  TestKeyResult,
} from './engine';

/**
 * A deterministic engine that never touches the network (docs/TESTING.md
 * section 4). It is compiled only into the E2E build (`--mode e2e`). Tests
 * script its answers through a scenario stored in chrome.storage.local, and
 * read back which methods were called. Calls are recorded without any text
 * or key.
 */

export const MOCK_SCENARIO_KEY = 'nib.mock.scenario';
export const MOCK_CALLS_KEY = 'nib.mock.calls';
const MAX_RECORDED_CALLS = 200;

const failureSchema = z.object({
  ok: z.literal(false),
  code: errorCodeSchema,
  field: z.enum(['check', 'rewrite']).nullable().default(null),
});

export const mockScenarioSchema = z.object({
  delayMs: z.number().int().min(0).max(60_000).default(0),
  testKey: z.union([z.object({ ok: z.literal(true) }), failureSchema]).optional(),
  check: z
    .object({ issues: z.array(issueSchema).default([]), error: errorCodeSchema.optional() })
    .optional(),
  rewrite: z
    .object({
      chunks: z.array(z.string()).default([]),
      stopReason: z.string().nullable().default('end_turn'),
      error: errorCodeSchema.optional(),
      /** Tokens to report, so tests can drive the budget (NET-07). */
      inTokens: z.number().int().min(0).default(0),
      outTokens: z.number().int().min(0).default(0),
    })
    .optional(),
});

export type MockScenario = z.infer<typeof mockScenarioSchema>;
export type MockScenarioInput = z.input<typeof mockScenarioSchema>;
export type MockMethod = 'testKey' | 'check' | 'rewrite' | 'rewrite.abort';
export interface MockCall {
  method: MockMethod;
  at: number;
}

export interface ScenarioSource {
  load(): Promise<MockScenario>;
  record(method: MockMethod): Promise<void>;
}

function parseScenario(value: unknown): MockScenario {
  const parsed = mockScenarioSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : mockScenarioSchema.parse({});
}

/** A fixed scenario held in memory (unit tests). */
export function staticScenario(
  input: MockScenarioInput = {},
  now: () => number = Date.now,
): ScenarioSource & { calls: MockCall[] } {
  const scenario = parseScenario(input);
  const calls: MockCall[] = [];
  return {
    calls,
    load: () => Promise.resolve(scenario),
    record: (method) => {
      calls.push({ method, at: now() });
      return Promise.resolve();
    },
  };
}

/** The scenario and call log in chrome.storage.local (E2E tests write and read them). */
export function storageScenario(
  area: KeyValueArea = localArea(),
  now: () => number = Date.now,
): ScenarioSource {
  return {
    async load() {
      return parseScenario((await area.get(MOCK_SCENARIO_KEY))[MOCK_SCENARIO_KEY]);
    },
    async record(method) {
      const stored = (await area.get(MOCK_CALLS_KEY))[MOCK_CALLS_KEY];
      const calls = Array.isArray(stored) ? (stored as MockCall[]) : [];
      calls.push({ method, at: now() });
      await area.set({ [MOCK_CALLS_KEY]: calls.slice(-MAX_RECORDED_CALLS) });
    },
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new NibError('ABORTED'));
      },
      { once: true },
    );
  });
}

export class MockEngine implements Engine {
  readonly kind = 'mock';
  readonly #source: ScenarioSource;

  constructor(source: ScenarioSource = staticScenario()) {
    this.#source = source;
  }

  async testKey({ apiKey, signal }: TestKeyRequest): Promise<TestKeyResult> {
    await this.#source.record('testKey');
    const scenario = await this.#source.load();
    await sleep(scenario.delayMs, signal);
    if (scenario.testKey) {
      return scenario.testKey.ok
        ? { ok: true, latencyMs: scenario.delayMs, usage: null }
        : { ok: false, code: scenario.testKey.code, field: scenario.testKey.field };
    }
    // Default: keys shaped like Anthropic keys work, anything else is rejected.
    return apiKey.startsWith('sk-ant-')
      ? { ok: true, latencyMs: scenario.delayMs, usage: null }
      : { ok: false, code: 'BAD_KEY', field: null };
  }

  async check({ model, signal }: CheckRequest): Promise<CheckResult> {
    await this.#source.record('check');
    const scenario = await this.#source.load();
    await sleep(scenario.delayMs, signal);
    if (scenario.check?.error) throw new NibError(scenario.check.error);
    return { issues: scenario.check?.issues ?? [], usage: { inTokens: 0, outTokens: 0, model } };
  }

  async *rewrite({ model, signal }: RewriteRequest): AsyncIterable<RewriteEvent> {
    await this.#source.record('rewrite');
    const scenario = await this.#source.load();
    const plan = scenario.rewrite ?? {
      chunks: [],
      stopReason: 'end_turn',
      inTokens: 0,
      outTokens: 0,
    };
    yield { type: 'thinking' };
    let fullText = '';
    try {
      for (const text of plan.chunks) {
        await sleep(scenario.delayMs, signal);
        if (signal?.aborted) throw new NibError('ABORTED');
        fullText += text;
        yield { type: 'delta', text };
      }
    } catch (error) {
      if (error instanceof NibError && error.code === 'ABORTED') {
        await this.#source.record('rewrite.abort');
      }
      throw error;
    }
    if (scenario.rewrite?.error) throw new NibError(scenario.rewrite.error);
    const usage = { inTokens: plan.inTokens, outTokens: plan.outTokens, model };
    yield { type: 'done', fullText, usage, billed: [usage], stopReason: plan.stopReason };
  }
}
