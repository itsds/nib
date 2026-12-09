import { z } from '../shared/zod';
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
/**
 * Live checks are recorded apart from the other calls: they run on their own
 * whenever you pause typing, so tests that count rewrites and key tests
 * aren't disturbed by them.
 */
export const MOCK_CHECKS_KEY = 'nib.mock.checks';
const MAX_RECORDED_CALLS = 200;

/**
 * A scripted issue. Without `paragraph_id` it applies to every paragraph
 * whose text contains `original` (tests don't know Nib's paragraph IDs).
 */
export const mockIssueSchema = issueSchema.extend({ paragraph_id: z.string().optional() });

const failureSchema = z.object({
  ok: z.literal(false),
  code: errorCodeSchema,
  field: z.enum(['check', 'rewrite']).nullable().default(null),
});

export const mockScenarioSchema = z.object({
  delayMs: z.number().int().min(0).max(60_000).default(0),
  testKey: z.union([z.object({ ok: z.literal(true) }), failureSchema]).optional(),
  check: z
    .object({
      issues: z.array(mockIssueSchema).default([]),
      error: errorCodeSchema.optional(),
      /** Overrides `delayMs` for checks: a late answer (TIM-01). */
      delayMs: z.number().int().min(0).max(60_000).optional(),
      outcome: z.enum(['ok', 'refusal', 'truncated', 'invalid']).default('ok'),
      /** Tokens to report per check, so tests can drive the budget (NET-07). */
      inTokens: z.number().int().min(0).default(0),
      outTokens: z.number().int().min(0).default(0),
    })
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
export type MockMethod = 'testKey' | 'check' | 'check.abort' | 'rewrite' | 'rewrite.abort';
/**
 * What a check was sent with, as switches and counts: how many units, the
 * settings that shape the answer, how many dictionary words and how long the
 * style profile is. Never any text (USR-06 tests read these).
 */
export interface MockCheckMeta {
  paragraphs: number;
  model?: string;
  effort?: string;
  dialect?: string;
  formality?: string;
  dictionaryWords?: number;
  styleChars?: number;
}

export interface MockCall extends Partial<MockCheckMeta> {
  method: MockMethod;
  at: number;
}

export interface ScenarioSource {
  load(): Promise<MockScenario>;
  record(method: MockMethod, meta?: MockCheckMeta): Promise<void>;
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
    record: (method, meta) => {
      calls.push({ method, at: now(), ...meta });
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
    async record(method, meta) {
      // Checks have their own log: live checking runs beside the other calls.
      const key = method.startsWith('check') ? MOCK_CHECKS_KEY : MOCK_CALLS_KEY;
      const stored = (await area.get(key))[key];
      const calls = Array.isArray(stored) ? (stored as MockCall[]) : [];
      calls.push({ method, at: now(), ...meta });
      await area.set({ [key]: calls.slice(-MAX_RECORDED_CALLS) });
    },
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  // Cancelled before the wait began (while the call was being recorded): an
  // abort event that already fired would never reach the listener below.
  if (signal?.aborted) return Promise.reject(new NibError('ABORTED'));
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

  async check(request: CheckRequest): Promise<CheckResult> {
    const { model, paragraphs, signal } = request;
    await this.#source.record('check', {
      paragraphs: paragraphs.length,
      model,
      effort: request.effort,
      dialect: request.dialect,
      formality: request.formality,
      dictionaryWords: request.dictionary.length,
      styleChars: request.styleProfile.length,
    });
    const scenario = await this.#source.load();
    const plan = scenario.check;
    try {
      await sleep(plan?.delayMs ?? scenario.delayMs, signal);
    } catch (error) {
      // TIM-09, FLD-13: the check was cancelled while it was out.
      await this.#source.record('check.abort');
      throw error;
    }
    if (plan?.error) throw new NibError(plan.error);
    const usage = { inTokens: plan?.inTokens ?? 0, outTokens: plan?.outTokens ?? 0, model };
    const outcome = plan?.outcome ?? 'ok';
    if (outcome !== 'ok') return { issues: [], usage, billed: [usage], outcome };
    const issues = paragraphs.flatMap((paragraph) =>
      (plan?.issues ?? [])
        .filter((issue) =>
          issue.paragraph_id === undefined
            ? paragraph.text.includes(issue.original)
            : issue.paragraph_id === paragraph.id,
        )
        .map((issue) => ({ ...issue, paragraph_id: paragraph.id })),
    );
    return { issues, usage, billed: [usage], outcome };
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
