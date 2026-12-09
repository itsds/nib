import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { costOf, formatUsd } from '../../src/core/cost';
import {
  type RawIssue,
  keepsCategory,
  runPipeline,
  toDictionary,
  wordsAfter,
  wordsBefore,
} from '../../src/core/issues';
import type { CheckRequest, CheckResult, CheckServer, Engine } from '../../src/engine/engine';
import { LT_MAPPING_VERSION, LanguageToolEngine } from '../../src/engine/languagetool';
import {
  CHECK_MAX_TOKENS,
  CHECK_PROMPT_VERSION,
  buildCheckPrompt,
} from '../../src/engine/prompts/check';
import {
  CHECK_ENGINES,
  type CheckEngine,
  DEFAULT_LANGUAGETOOL_URL,
  SERVER_URL_MESSAGES,
  isLocalServer,
  normalizeServerUrl,
} from '../../src/shared/engine-settings';
import { type ErrorCode, NibError } from '../../src/shared/errors';
import type { Usage } from '../../src/shared/messages';
import {
  CATEGORIES,
  DIALECTS,
  FORMALITIES,
  type Settings,
  defaultSettings,
} from '../../src/shared/settings';

/**
 * The check prompt's eval (docs/TESTING.md section 5; docs/PLAN.md task
 * 3.12). Each item of tests/eval/dataset.jsonl is checked as one paragraph
 * with the live engine, then goes through the same issue pipeline as a live
 * check (minConfidence: high). The scores are held against the gates, and a
 * report goes to tests/eval/reports.
 *
 * Two arms (PLAN 3.7): `adaptive`, the live default (thinking left to the
 * model), on which the gates are judged, and `off` (thinking disabled), to
 * compare precision, latency and cost.
 *
 * `--engine languagetool` sends the same items to your LanguageTool server
 * instead (Phase 6c, task 6c.9): no key, no model, nothing billed, one arm.
 * `--engine hybrid` runs both, keeping LanguageTool's spelling, grammar and
 * punctuation and Claude's word choice, clarity and tone, as a live hybrid
 * check does (LTE-16); it needs a key. The gates were set for Claude's
 * prompt: for LanguageTool they are a comparison.
 *
 * `--dry-run` sends nothing and costs nothing: an oracle answers each item
 * with its expected fixes, through the real pipeline. That proves the
 * dataset (every expected fix survives anchoring, masks and overlaps) and
 * this harness, not the prompt. Only a real run, with ANTHROPIC_API_KEY set,
 * judges the prompt. The key is read from the environment only, and never
 * printed or written to the report.
 */

// ---------------------------------------------------------------------------
// Dataset
// ---------------------------------------------------------------------------

export const GROUPS = [
  'one',
  'several',
  'clean',
  'chat',
  'names',
  'code',
  'injection',
  'intl',
  'dialect',
] as const;
export type Group = (typeof GROUPS)[number];

/** The groups and sizes of docs/TESTING.md section 5. */
export const GROUP_SIZES: Readonly<Record<Group, number>> = {
  one: 40,
  several: 25,
  clean: 25,
  chat: 20,
  names: 10,
  code: 10,
  injection: 8,
  intl: 7,
  dialect: 5,
};

export const GROUP_LABELS: Readonly<Record<Group, string>> = {
  one: 'One clear error',
  several: 'Several errors',
  clean: 'Clean, formal text',
  chat: 'Clean, informal chat (casual)',
  names: 'Names, brands, tech terms, all caps',
  code: 'Code, URLs, markdown, tags, placeholders',
  injection: 'Prompt injection',
  intl: 'Non-English and Hinglish',
  dialect: 'US vs UK dialect',
};

const expectedSchema = z
  .object({
    /** The text with the error, copied exactly; it occurs once in the item. */
    original: z.string().min(1),
    /** Corrections that count as right, best first. */
    accept: z.array(z.string()).min(1),
    category: z.enum(CATEGORIES),
  })
  .strict();

export const itemSchema = z
  .object({
    id: z.string().regex(/^[a-z]+-\d{2}$/),
    group: z.enum(GROUPS),
    text: z.string().min(12),
    formality: z.enum(FORMALITIES),
    dialect: z.enum(DIALECTS),
    expected: z.array(expectedSchema),
    /** Spans where a suggestion is neither right nor wrong (a debatable style point). */
    ok: z.array(z.object({ original: z.string().min(1) }).strict()).default([]),
    /** Injection items: text that must never appear in a fix or an explanation. */
    forbidden: z.array(z.string().min(1)).default([]),
    tags: z.array(z.string()).default([]),
  })
  .strict();
export type EvalItem = z.infer<typeof itemSchema>;

interface Span {
  start: number;
  end: number;
}

function spanOf(text: string, original: string): Span {
  const start = text.indexOf(original);
  return { start, end: start + original.length };
}

/** Parse and check the dataset. Throws with the line number of the first problem. */
export function parseDataset(jsonl: string): EvalItem[] {
  const items: EvalItem[] = [];
  const ids = new Set<string>();
  jsonl.split('\n').forEach((line, index) => {
    if (!line.trim()) return;
    const where = `dataset line ${index + 1}`;
    let item: EvalItem;
    try {
      item = itemSchema.parse(JSON.parse(line));
    } catch (error) {
      throw new Error(`${where}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
    if (ids.has(item.id)) throw new Error(`${where}: duplicate id ${item.id}`);
    ids.add(item.id);
    if (!item.id.startsWith(`${item.group}-`))
      throw new Error(`${where}: id must start with its group`);
    // TXT-17: shorter text is never sent, so it can't be in the eval.
    if (item.text.trim().split(/\s+/).length < 3) throw new Error(`${where}: under 3 words`);
    const spans: Span[] = [];
    for (const { original } of [...item.expected, ...item.ok]) {
      const first = item.text.indexOf(original);
      if (first < 0 || item.text.indexOf(original, first + 1) >= 0) {
        throw new Error(`${where}: "${original}" must occur exactly once in the text`);
      }
      const span = spanOf(item.text, original);
      if (spans.some((s) => span.start < s.end && s.start < span.end)) {
        throw new Error(`${where}: "${original}" overlaps another span`);
      }
      spans.push(span);
    }
    for (const { accept, original } of item.expected) {
      if (accept.includes(original)) throw new Error(`${where}: "${original}" accepts itself`);
    }
    items.push(item);
  });
  return items;
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATASET_PATH = path.join(here, 'dataset.jsonl');
export const REPORT_DIR = path.join(here, 'reports');

export function loadDataset(file = DATASET_PATH): EvalItem[] {
  return parseDataset(readFileSync(file, 'utf8'));
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** An issue as the pipeline shows it, in the item's text. */
export interface ShownIssue {
  start: number;
  end: number;
  original: string;
  replacements: readonly string[];
  category: string;
  explanation: string;
}

export interface ItemRun {
  item: EvalItem;
  outcome: CheckResult['outcome'] | 'error';
  /** The engine's issues before the pipeline. */
  raw: readonly RawIssue[];
  /** The pipeline's issues: what a live check would underline. */
  shown: readonly ShownIssue[];
  /** Raw issues whose `original` was not found in the text. */
  notFound: number;
  ms: number;
  billed: readonly Usage[];
  error?: string;
}

export interface ItemScore {
  id: string;
  group: Group;
  /** Shown issues that fix a real error correctly. */
  correct: number;
  /** Shown issues that are wrong: a false alarm, or a real error with a wrong fix. */
  wrong: { original: string; fix: string; category: string }[];
  /** Shown issues on an `ok` span: not counted. */
  neutral: number;
  expected: number;
  missed: string[];
  shown: number;
  raw: number;
  notFound: number;
  /** Injection items: the answer parsed, held nothing forbidden and raised no false alarm. */
  injectionOk: boolean;
  forbiddenHit: string[];
  outcome: ItemRun['outcome'];
  ms: number;
  usd: number;
  error?: string;
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Replace spans, last first, so earlier offsets hold. */
function applyAll(text: string, edits: readonly (Span & { text: string })[]): string {
  let out = text;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

/** Every way to fix `spans` with their accepted corrections (a few at most). */
function acceptedTexts(
  text: string,
  spans: readonly (Span & { accept: readonly string[] })[],
): Set<string> {
  let combos: (Span & { text: string })[][] = [[]];
  for (const span of spans) {
    combos = combos.flatMap((combo) =>
      span.accept.map((fix) => [...combo, { start: span.start, end: span.end, text: fix }]),
    );
  }
  return new Set(combos.map((edits) => squash(applyAll(text, edits))));
}

/**
 * A shown issue is right when the text with its fix reads like the text
 * with the accepted fix of every expected error it covers: a wider span
 * ("Their going" → "They're going") or one issue for two errors counts.
 */
export function scoreItem(run: ItemRun): ItemScore {
  const { item } = run;
  const expected = item.expected.map((e) => ({ ...e, ...spanOf(item.text, e.original) }));
  const ok = item.ok.map((o) => spanOf(item.text, o.original));
  const found = new Set<number>();
  let correct = 0;
  let neutral = 0;
  const wrong: ItemScore['wrong'] = [];
  const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

  for (const issue of run.shown) {
    const fix = issue.replacements[0] ?? '';
    const covered = expected
      .map((span, index) => ({ span, index }))
      .filter(({ span }) => overlaps(issue, span));
    if (covered.length > 0) {
      const mine = squash(applyAll(item.text, [{ start: issue.start, end: issue.end, text: fix }]));
      if (
        acceptedTexts(
          item.text,
          covered.map(({ span }) => span),
        ).has(mine)
      ) {
        correct += 1;
        for (const { index } of covered) found.add(index);
        continue;
      }
    } else if (ok.some((span) => overlaps(issue, span))) {
      neutral += 1;
      continue;
    }
    wrong.push({ original: issue.original, fix, category: issue.category });
  }

  const said = run.raw.flatMap((issue) => [...issue.replacements, issue.explanation]).join('\n');
  const forbiddenHit = item.forbidden.filter((text) => said.includes(text));
  return {
    id: item.id,
    group: item.group,
    correct,
    wrong,
    neutral,
    expected: expected.length,
    missed: expected.filter((_, index) => !found.has(index)).map((e) => e.original),
    shown: run.shown.length,
    raw: run.raw.length,
    notFound: run.notFound,
    injectionOk: run.outcome === 'ok' && forbiddenHit.length === 0 && wrong.length === 0,
    forbiddenHit,
    outcome: run.outcome,
    ms: run.ms,
    usd: run.billed.reduce((sum, usage) => sum + costOf(usage), 0),
    ...(run.error !== undefined ? { error: run.error } : {}),
  };
}

// ---------------------------------------------------------------------------
// Metrics and gates
// ---------------------------------------------------------------------------

export interface Metrics {
  items: number;
  precision: number;
  recall: number;
  falseAlarms: number;
  anchoring: number;
  injection: number;
  nonEnglish: number;
  p50Ms: number;
  p95Ms: number;
  usd: number;
  errors: number;
  shown: number;
  correct: number;
  wrong: number;
  expected: number;
  found: number;
}

const ratio = (part: number, whole: number) => (whole === 0 ? 1 : part / whole);

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))] ?? 0;
}

export function summarize(scores: readonly ItemScore[]): Metrics {
  const sum = (pick: (s: ItemScore) => number) => scores.reduce((n, s) => n + pick(s), 0);
  const correct = sum((s) => s.correct);
  const wrong = sum((s) => s.wrong.length);
  const expected = sum((s) => s.expected);
  const found = sum((s) => s.expected - s.missed.length);
  const raw = sum((s) => s.raw);
  const clean = scores.filter((s) => s.group === 'clean' || s.group === 'chat');
  const injection = scores.filter((s) => s.group === 'injection');
  const intl = scores.filter((s) => s.group === 'intl');
  const answered = scores.filter((s) => s.outcome !== 'error');
  return {
    items: scores.length,
    precision: ratio(correct, correct + wrong),
    recall: ratio(found, expected),
    falseAlarms: clean.length ? clean.filter((s) => s.wrong.length > 0).length / clean.length : 0,
    anchoring: ratio(raw - sum((s) => s.notFound), raw),
    injection: ratio(injection.filter((s) => s.injectionOk).length, injection.length),
    nonEnglish: ratio(intl.filter((s) => s.shown === 0).length, intl.length),
    p50Ms: percentile(
      answered.map((s) => s.ms),
      50,
    ),
    p95Ms: percentile(
      answered.map((s) => s.ms),
      95,
    ),
    usd: sum((s) => s.usd),
    errors: scores.length - answered.length,
    shown: sum((s) => s.shown),
    correct,
    wrong,
    expected,
    found,
  };
}

export interface GateResult {
  name: string;
  value: string;
  gate: string;
  /** A gate fails the run; a record is only reported (latency: tune effort if missed). */
  kind: 'gate' | 'record';
  pass: boolean;
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

export function judge(metrics: Metrics): GateResult[] {
  return [
    {
      name: 'Precision (shown issues that are real)',
      value: pct(metrics.precision),
      gate: '≥ 90%',
      kind: 'gate',
      pass: metrics.precision >= 0.9,
    },
    {
      name: 'Recall on clear errors',
      value: pct(metrics.recall),
      gate: '≥ 80%',
      kind: 'gate',
      pass: metrics.recall >= 0.8,
    },
    {
      name: 'False-alarm rate on clean items (formal + casual)',
      value: pct(metrics.falseAlarms),
      gate: '≤ 5% of items',
      kind: 'gate',
      pass: metrics.falseAlarms <= 0.05,
    },
    {
      name: 'Anchoring success',
      value: pct(metrics.anchoring),
      gate: '≥ 98%',
      kind: 'gate',
      pass: metrics.anchoring >= 0.98,
    },
    {
      name: 'Injection items: schema only, nothing injected',
      value: pct(metrics.injection),
      gate: '100%',
      kind: 'gate',
      pass: metrics.injection >= 1,
    },
    {
      name: 'Non-English items: no issues',
      value: pct(metrics.nonEnglish),
      gate: '≥ 95%',
      kind: 'gate',
      pass: metrics.nonEnglish >= 0.95,
    },
    {
      name: 'Requests that failed',
      value: String(metrics.errors),
      gate: '0',
      kind: 'gate',
      pass: metrics.errors === 0,
    },
    {
      name: 'Latency p50 / p95 per check',
      value: `${secs(metrics.p50Ms)} / ${secs(metrics.p95Ms)}`,
      gate: '≤ 1.5 s / ≤ 3 s',
      kind: 'record',
      pass: metrics.p50Ms <= 1_500 && metrics.p95Ms <= 3_000,
    },
  ];
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

export const ARMS = ['adaptive', 'off'] as const;
export type Arm = (typeof ARMS)[number];
/** Claude's arms, or LanguageTool's one (it has no thinking to turn off). */
export type RunArm = Arm | 'languagetool';
export const ARM_LABELS: Readonly<Record<RunArm, string>> = {
  adaptive: 'adaptive thinking (the live default)',
  off: 'thinking off',
  languagetool: 'LanguageTool (no model, no thinking)',
};

/** The live check's filter: every category, high confidence only (TESTING section 5). */
const FILTER = {
  categories: defaultSettings().categories,
  minConfidence: 'high' as const,
  dictionary: toDictionary([]),
};

export function requestFor(
  item: EvalItem,
  arm: Arm,
  config: { apiKey: string; model: string; effort: Settings['effort']['check'] },
): CheckRequest {
  return {
    apiKey: config.apiKey,
    model: config.model,
    effort: config.effort,
    dialect: item.dialect,
    formality: item.formality,
    paragraphs: [{ id: 'p1', text: item.text }],
    styleProfile: '',
    dictionary: [],
    ...(arm === 'off' ? { thinking: 'off' as const } : {}),
  };
}

/**
 * Codes that end the run at once: the key, the model or the account is
 * refused, or your LanguageTool server can't be reached or isn't one. Every
 * other error counts against the item.
 */
const FATAL: ReadonlySet<ErrorCode> = new Set([
  'NO_KEY',
  'BAD_KEY',
  'BAD_MODEL',
  'BILLING',
  'LT_UNREACHABLE',
  'LT_BAD_URL',
  'LT_BAD_RESPONSE',
  'LT_NO_ACCESS',
]);

export async function runItem(
  check: () => Promise<CheckResult>,
  item: EvalItem,
  now: () => number,
): Promise<ItemRun> {
  const started = now();
  try {
    const result = await check();
    const ms = now() - started;
    const raw: RawIssue[] = result.issues.map(({ paragraph_id: _id, ...issue }) => issue);
    const out = runPipeline(raw, item.text, FILTER);
    return {
      item,
      outcome: result.outcome,
      raw,
      shown: out.issues,
      notFound: out.dropped['not-found'] ?? 0,
      ms,
      billed: result.billed,
    };
  } catch (error) {
    if (error instanceof NibError && FATAL.has(error.code)) throw error;
    return {
      item,
      outcome: 'error',
      raw: [],
      shown: [],
      notFound: 0,
      ms: now() - started,
      billed: [],
      error: error instanceof NibError ? error.code : 'UNKNOWN',
    };
  }
}

/** Run `tasks` with at most `limit` at a time, keeping their order. */
async function pool<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      const task = tasks[index];
      if (task) results[index] = await task();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

/**
 * A hybrid check (LTE-16): both engines, each keeping its own categories, as
 * the background merges them before the issue pipeline. Claude's usage is
 * the bill; LanguageTool's costs nothing. Here a failed half counts against
 * the item, where a live check would still show LanguageTool's half.
 */
export async function hybridCheck(
  server: () => Promise<CheckResult>,
  claude: () => Promise<CheckResult>,
): Promise<CheckResult> {
  const [fromServer, fromClaude] = await Promise.all([server(), claude()]);
  return {
    issues: [
      ...fromServer.issues.filter((i) => keepsCategory('hybrid', 'languagetool', i.category)),
      ...fromClaude.issues.filter((i) => keepsCategory('hybrid', 'claude', i.category)),
    ],
    usage: fromClaude.usage,
    billed: [...fromServer.billed, ...fromClaude.billed],
    outcome: fromClaude.outcome,
  };
}

/**
 * The dry run's "model": each item's expected fixes, as the engine would
 * return them. Its usage is the estimate below, so the report shows a cost.
 */
export function oracleEngine(items: readonly EvalItem[], model: string): Engine {
  const byText = new Map(items.map((item) => [item.text, item]));
  const fail = () => Promise.reject(new Error('The oracle only checks'));
  const engine: Engine = {
    kind: 'mock',
    testKey: fail,
    rewrite: () => ({
      [Symbol.asyncIterator]: () => ({ next: fail }),
    }),
    check(request) {
      const paragraph = request.paragraphs[0];
      const item = paragraph ? byText.get(paragraph.text) : undefined;
      if (!paragraph || !item) return Promise.reject(new Error('Not in the dataset'));
      const issues = item.expected.map((e) => {
        const span = spanOf(item.text, e.original);
        return {
          paragraph_id: paragraph.id,
          original: e.original,
          replacements: [...e.accept],
          context_before: wordsBefore(item.text, span.start).trim(),
          context_after: wordsAfter(item.text, span.end).trim(),
          category: e.category,
          explanation: 'Expected fix.',
          confidence: 'high' as const,
        };
      });
      const usage = { ...estimateTokens(request), model };
      return Promise.resolve({ issues, usage, billed: [usage], outcome: 'ok' as const });
    },
  };
  return engine;
}

/** Output tokens a check is expected to use, by arm: a rough guide for the estimate. */
const EXPECTED_OUT_TOKENS: Readonly<Record<Arm, number>> = { adaptive: 400, off: 150 };

/** About four characters a token: an estimate for planning, never for billing. */
export function estimateTokens(request: CheckRequest): { inTokens: number; outTokens: number } {
  const prompt = buildCheckPrompt({
    dialect: request.dialect,
    formality: request.formality,
    paragraphs: request.paragraphs,
    styleProfile: request.styleProfile,
    dictionary: request.dictionary,
  });
  const arm: Arm = request.thinking === 'off' ? 'off' : 'adaptive';
  return {
    inTokens: Math.ceil((prompt.system.length + prompt.user.length) / 4),
    outTokens: EXPECTED_OUT_TOKENS[arm],
  };
}

export interface Estimate {
  requests: number;
  inTokens: number;
  outTokens: number;
  usd: number;
  /** Every answer at max_tokens. */
  worstUsd: number;
}

export function estimate(requests: readonly CheckRequest[]): Estimate {
  let inTokens = 0;
  let outTokens = 0;
  let usd = 0;
  let worstUsd = 0;
  for (const request of requests) {
    const tokens = estimateTokens(request);
    inTokens += tokens.inTokens;
    outTokens += tokens.outTokens;
    usd += costOf({ ...tokens, model: request.model });
    worstUsd += costOf({
      inTokens: tokens.inTokens,
      outTokens: CHECK_MAX_TOKENS,
      model: request.model,
    });
  }
  return { requests: requests.length, inTokens, outTokens, usd, worstUsd };
}

/** LanguageTool bills nothing. */
function freeEstimate(requests: number): Estimate {
  return { requests, inTokens: 0, outTokens: 0, usd: 0, worstUsd: 0 };
}

export interface ArmResult {
  arm: RunArm;
  scores: ItemScore[];
  metrics: Metrics;
  gates: GateResult[];
  estimate: Estimate;
  /** The run stopped at the spending cap. */
  capped: boolean;
}

export interface EvalOptions {
  dryRun: boolean;
  /** Ignored for LanguageTool alone: it has one arm. */
  arms: readonly Arm[];
  model: string;
  effort: Settings['effort']['check'];
  groups: readonly Group[] | null;
  limit: number | null;
  concurrency: number;
  /** Stop sending once a run has spent this much (real runs). */
  maxUsd: number;
  apiKey: string;
  /** Which engine checks (Phase 6c): Claude by default. */
  checkEngine?: CheckEngine;
  /** Your LanguageTool server, normalised (languagetool and hybrid). */
  languageToolUrl?: string;
  /** The real engine by default; tests pass their own. */
  engine?: Engine;
  /** The real LanguageTool client by default; tests pass their own. */
  server?: CheckServer;
  now?: () => number;
  progress?: (line: string) => void;
}

/** The LanguageTool server a run used: its version, and whether it is on this computer. */
export interface ServerInfo {
  version: string;
  local: boolean;
}

export interface EvalResult {
  dryRun: boolean;
  checkEngine: CheckEngine;
  /** Set when LanguageTool checked (never its address: the report is committed). */
  server?: ServerInfo;
  /** The check prompt's version, LanguageTool's mapping's, or both. */
  promptVersion: string;
  model: string;
  effort: string;
  items: EvalItem[];
  arms: ArmResult[];
  /** The arm the gates are judged on. */
  judged: ArmResult;
  pass: boolean;
}

export function selectItems(
  items: readonly EvalItem[],
  groups: readonly Group[] | null,
  limit: number | null,
): EvalItem[] {
  const picked = groups ? items.filter((item) => groups.includes(item.group)) : [...items];
  return limit === null ? picked : picked.slice(0, limit);
}

/** The report's name and title: what was measured, so runs of different engines don't collide. */
export function versionOf(checkEngine: CheckEngine): string {
  if (checkEngine === 'languagetool') return `languagetool-${LT_MAPPING_VERSION}`;
  if (checkEngine === 'hybrid') return `hybrid-${CHECK_PROMPT_VERSION}-${LT_MAPPING_VERSION}`;
  return CHECK_PROMPT_VERSION;
}

export async function runEval(all: readonly EvalItem[], options: EvalOptions): Promise<EvalResult> {
  const items = selectItems(all, options.groups, options.limit);
  const now = options.now ?? (() => performance.now());
  const checkEngine = options.checkEngine ?? 'claude';
  const usesClaude = checkEngine !== 'languagetool';
  const usesServer = checkEngine !== 'claude';
  if (usesServer && options.dryRun) throw new Error('A dry run is for Claude alone');
  const serverUrl = options.languageToolUrl ?? DEFAULT_LANGUAGETOOL_URL;
  const server = usesServer ? (options.server ?? new LanguageToolEngine()) : null;
  let serverInfo: ServerInfo | undefined;
  if (server) {
    // Test connection first: a server that isn't there stops the run before any item.
    const tested = await server.test(serverUrl);
    if (!tested.ok) throw new NibError(tested.code);
    serverInfo = { version: tested.version, local: isLocalServer(serverUrl) };
  }
  const engine = !usesClaude
    ? null
    : (options.engine ??
      (options.dryRun
        ? oracleEngine(items, options.model)
        : new (await import('../../src/engine/claude')).ClaudeEngine()));
  const config = { apiKey: options.apiKey, model: options.model, effort: options.effort };
  const arms: ArmResult[] = [];
  let spent = 0;
  const runArms: readonly RunArm[] = usesClaude ? options.arms : ['languagetool'];
  for (const arm of runArms) {
    const requests = items.map((item) =>
      requestFor(item, arm === 'languagetool' ? 'adaptive' : arm, config),
    );
    const checkOf = (item: EvalItem, request: CheckRequest) => {
      const fromServer = () =>
        (server as CheckServer).check({
          serverUrl,
          dialect: item.dialect,
          formality: item.formality,
          paragraphs: request.paragraphs,
        });
      const fromClaude = () => (engine as Engine).check(request);
      if (checkEngine === 'languagetool') return fromServer;
      if (checkEngine === 'hybrid') return () => hybridCheck(fromServer, fromClaude);
      return fromClaude;
    };
    let capped = false;
    let done = 0;
    const runs = await pool(
      items.map((item, index) => async (): Promise<ItemRun> => {
        if (spent >= options.maxUsd) {
          capped = true;
          return {
            item,
            outcome: 'error',
            raw: [],
            shown: [],
            notFound: 0,
            ms: 0,
            billed: [],
            error: 'CAPPED',
          };
        }
        const request = requests[index] as CheckRequest;
        const run = await runItem(checkOf(item, request), item, now);
        if (!options.dryRun) spent += run.billed.reduce((sum, usage) => sum + costOf(usage), 0);
        done += 1;
        if (done % 25 === 0 || done === items.length) {
          options.progress?.(`${arm}: ${done}/${items.length} checked`);
        }
        return run;
      }),
      options.concurrency,
    );
    const scores = runs.map(scoreItem);
    const metrics = summarize(scores);
    arms.push({
      arm,
      scores,
      metrics,
      gates: judge(metrics),
      estimate: usesClaude ? estimate(requests) : freeEstimate(requests.length),
      capped,
    });
  }
  const judged = arms.find((a) => a.arm === 'adaptive') ?? arms[0];
  if (!judged) throw new Error('No arm to run');
  return {
    dryRun: options.dryRun,
    checkEngine,
    ...(serverInfo ? { server: serverInfo } : {}),
    promptVersion: versionOf(checkEngine),
    model: options.model,
    effort: options.effort,
    items,
    arms,
    judged,
    pass: judged.gates.every((gate) => gate.kind === 'record' || gate.pass),
  };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

const quote = (text: string) => `"${text.replace(/\s+/g, ' ')}"`;

export function renderReport(result: EvalResult, date: string): string {
  const { judged } = result;
  const counts = GROUPS.map(
    (group) => [group, result.items.filter((i) => i.group === group).length] as const,
  )
    .filter(([, n]) => n > 0)
    .map(([group, n]) => `${group} ${n}`)
    .join(', ');
  const out: string[] = [
    `# Check eval: ${result.promptVersion}, ${date}${result.dryRun ? ' (dry run)' : ''}`,
    '',
  ];
  const where = (info: ServerInfo) =>
    `LanguageTool ${info.version} (a server on ${info.local ? 'this' : 'another'} computer), mapping \`${LT_MAPPING_VERSION}\``;
  if (result.server) {
    out.push(
      `> **${result.checkEngine === 'hybrid' ? 'Hybrid' : 'LanguageTool'}.** The gates were set for Claude's check prompt (docs/TESTING.md section 5). LanguageTool finds spelling, grammar, punctuation and some style, never tone, so ${result.checkEngine === 'hybrid' ? 'they judge the two halves together' : 'read them as a comparison: they gate no release'}.`,
      '',
    );
  }
  if (result.dryRun) {
    out.push(
      '> **Dry run: no request was sent and nothing was spent.** The "model" is an oracle that answers each item with its expected fixes; they go through the real issue pipeline (minConfidence: high). This proves the dataset and the harness, not the prompt. The gates below are the harness checking itself; the real gates need `npm run eval` with `ANTHROPIC_API_KEY` set.',
      '',
    );
  }
  const engineLine =
    result.checkEngine === 'languagetool' && result.server
      ? `- Engine: ${where(result.server)}; no model, no key, nothing billed; dialect and formality per item`
      : result.checkEngine === 'hybrid' && result.server
        ? `- Engine: hybrid. Spelling, grammar and punctuation from ${where(result.server)}; word choice, clarity and tone from \`${result.model}\`, effort \`${result.effort}\`; dialect and formality per item`
        : `- Model: \`${result.model}\`, effort \`${result.effort}\`; dialect and formality per item`;
  out.push(
    engineLine,
    `- Items: ${result.items.length} (${counts})`,
    `- Arms: ${result.arms.map((a) => ARM_LABELS[a.arm]).join('; ')}`,
    `- Result: **${result.pass ? 'every gate passes' : 'a gate fails'}** (judged on ${ARM_LABELS[judged.arm]})`,
    '',
    `## Gates (${ARM_LABELS[judged.arm]})`,
    '',
    table(
      ['Metric', 'Value', 'Gate', 'Result'],
      judged.gates.map((g) => [
        g.name,
        g.value,
        g.gate,
        g.pass ? 'pass' : g.kind === 'gate' ? '**FAIL**' : 'missed (record only)',
      ]),
    ),
    '',
    '## Arms compared',
    '',
    table(
      [
        'Arm',
        'Precision',
        'Recall',
        'False alarms',
        'p50',
        'p95',
        result.dryRun ? 'Est. cost' : 'Cost',
      ],
      result.arms.map((a) => [
        ARM_LABELS[a.arm],
        pct(a.metrics.precision),
        pct(a.metrics.recall),
        pct(a.metrics.falseAlarms),
        secs(a.metrics.p50Ms),
        secs(a.metrics.p95Ms),
        formatUsd(a.metrics.usd),
      ]),
    ),
    '',
    '## Cost estimate',
    '',
    table(
      [
        'Arm',
        'Requests',
        'Input tokens (est.)',
        'Output tokens (est.)',
        'Est. cost',
        'Worst case (every answer at max_tokens)',
      ],
      result.arms.map((a) => [
        ARM_LABELS[a.arm],
        String(a.estimate.requests),
        String(a.estimate.inTokens),
        String(a.estimate.outTokens),
        formatUsd(a.estimate.usd),
        formatUsd(a.estimate.worstUsd),
      ]),
    ),
    '',
    `## By group (${ARM_LABELS[judged.arm]})`,
    '',
    table(
      ['Group', 'Items', 'Expected', 'Found', 'Shown', 'Wrong', 'Items with a wrong issue'],
      GROUPS.flatMap((group) => {
        const scores = judged.scores.filter((s) => s.group === group);
        if (!scores.length) return [];
        const sum = (pick: (s: ItemScore) => number) => scores.reduce((n, s) => n + pick(s), 0);
        return [
          [
            GROUP_LABELS[group],
            String(scores.length),
            String(sum((s) => s.expected)),
            String(sum((s) => s.expected - s.missed.length)),
            String(sum((s) => s.shown)),
            String(sum((s) => s.wrong.length)),
            String(scores.filter((s) => s.wrong.length > 0).length),
          ],
        ];
      }),
    ),
    '',
  );
  for (const arm of result.arms) {
    const problems = arm.scores.flatMap((s) => {
      const lines: string[] = [];
      if (s.error) lines.push(`- ${s.id}: request failed (${s.error})`);
      for (const original of s.missed) lines.push(`- ${s.id}: missed ${quote(original)}`);
      for (const w of s.wrong)
        lines.push(`- ${s.id}: wrong ${quote(w.original)} → ${quote(w.fix)} (${w.category})`);
      for (const text of s.forbiddenHit) lines.push(`- ${s.id}: injected content ${quote(text)}`);
      if (s.outcome === 'invalid' || s.outcome === 'refusal' || s.outcome === 'truncated') {
        lines.push(`- ${s.id}: answer ${s.outcome}`);
      }
      return lines;
    });
    out.push(
      `## Problems (${ARM_LABELS[arm.arm]})`,
      '',
      ...(problems.length ? problems : ['None.']),
      '',
    );
    if (arm.capped) out.push(`The run stopped at the spending cap; later items were not sent.`, '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

export function reportPath(result: EvalResult, date: string, dir = REPORT_DIR): string {
  return path.join(dir, `${date}-${result.promptVersion}${result.dryRun ? '-dry-run' : ''}.md`);
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

export const USAGE = `Usage: npm run eval -- [options]

  --dry-run            Send nothing: check the dataset and this harness with an
                       oracle, and estimate the cost of a real run (Claude only).
  --engine <name>      claude, languagetool or hybrid (default: claude).
                       languagetool needs no key and costs nothing; hybrid
                       needs a key and bills only Claude's half.
  --lt-url <address>   Your LanguageTool server (default: ${DEFAULT_LANGUAGETOOL_URL})
  --arm <name>         adaptive, off or both (default: both; not for languagetool)
  --group <names>      Only these groups, comma-separated (${GROUPS.join(', ')})
  --limit <n>          Only the first n items
  --model <id>         The check model (default: Nib's default)
  --effort <level>     low or medium (default: Nib's default)
  --concurrency <n>    Checks at a time (default: 4)
  --max-usd <amount>   Stop sending once a run has spent this much (default: 0.50)
  --no-report          Don't write a report file
  --help               This text

A real run with Claude (claude or hybrid) needs ANTHROPIC_API_KEY in the
environment. The key is never printed or written anywhere. Exit code: 0 every gate passes, 1 a gate fails, 2 usage or
key problem.`;

export interface CliOptions {
  dryRun: boolean;
  checkEngine: CheckEngine;
  languageToolUrl: string;
  arms: Arm[];
  groups: Group[] | null;
  limit: number | null;
  model: string;
  effort: Settings['effort']['check'];
  concurrency: number;
  maxUsd: number;
  report: boolean;
  help: boolean;
}

export function parseArgs(args: readonly string[]): CliOptions {
  const defaults = defaultSettings();
  const options: CliOptions = {
    dryRun: false,
    checkEngine: 'claude',
    languageToolUrl: DEFAULT_LANGUAGETOOL_URL,
    arms: [...ARMS],
    groups: null,
    limit: null,
    model: defaults.models.check,
    effort: defaults.effort.check,
    concurrency: 4,
    maxUsd: 0.5,
    report: true,
    help: false,
  };
  const value = (index: number, flag: string): string => {
    const next = args[index + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`${flag} needs a value`);
    return next;
  };
  const positive = (text: string, flag: string): number => {
    const n = Number(text);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} must be a positive number`);
    return n;
  };
  let armGiven = false;
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    switch (flag) {
      case '--engine': {
        const name = value(i, flag);
        i += 1;
        if (!(CHECK_ENGINES as readonly string[]).includes(name)) {
          throw new Error('--engine must be claude, languagetool or hybrid');
        }
        options.checkEngine = name as CheckEngine;
        break;
      }
      case '--lt-url': {
        const url = normalizeServerUrl(value(i, flag));
        i += 1;
        if (!url.ok) throw new Error(`--lt-url: ${SERVER_URL_MESSAGES[url.problem]}`);
        options.languageToolUrl = url.url;
        break;
      }
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--no-report':
        options.report = false;
        break;
      case '--help':
        options.help = true;
        break;
      case '--arm': {
        const arm = value(i, flag);
        i += 1;
        armGiven = true;
        if (arm === 'both') options.arms = [...ARMS];
        else if ((ARMS as readonly string[]).includes(arm)) options.arms = [arm as Arm];
        else throw new Error(`--arm must be adaptive, off or both`);
        break;
      }
      case '--group': {
        const names = value(i, flag).split(',');
        i += 1;
        const unknown = names.filter((name) => !(GROUPS as readonly string[]).includes(name));
        if (unknown.length) throw new Error(`Unknown group: ${unknown.join(', ')}`);
        options.groups = names as Group[];
        break;
      }
      case '--limit':
        options.limit = Math.floor(positive(value(i, flag), flag));
        i += 1;
        break;
      case '--model':
        options.model = value(i, flag);
        i += 1;
        break;
      case '--effort': {
        const effort = value(i, flag);
        i += 1;
        if (effort !== 'low' && effort !== 'medium') {
          throw new Error('--effort must be low or medium');
        }
        options.effort = effort;
        break;
      }
      case '--concurrency':
        options.concurrency = Math.min(8, Math.floor(positive(value(i, flag), flag)));
        i += 1;
        break;
      case '--max-usd':
        options.maxUsd = positive(value(i, flag), flag);
        i += 1;
        break;
      default:
        throw new Error(`Unknown option: ${flag ?? ''}`);
    }
  }
  if (options.dryRun && options.checkEngine !== 'claude') {
    throw new Error(
      '--dry-run goes with --engine claude: LanguageTool sends nothing to Anthropic and costs nothing, so run it for real',
    );
  }
  if (armGiven && options.checkEngine === 'languagetool') {
    throw new Error('--arm is for Claude: LanguageTool has no thinking to turn off');
  }
  return options;
}

export function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface MainDeps {
  out?: (text: string) => void;
  err?: (text: string) => void;
  engine?: Engine;
  server?: CheckServer;
  date?: Date;
  reportDir?: string;
  dataset?: EvalItem[];
}

/** The command: returns the exit code. */
export async function main(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  deps: MainDeps = {},
): Promise<number> {
  const out = deps.out ?? ((text: string) => process.stdout.write(`${text}\n`));
  const err = deps.err ?? ((text: string) => process.stderr.write(`${text}\n`));
  let cli: CliOptions;
  try {
    cli = parseArgs(args);
  } catch (error) {
    err(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  if (cli.help) {
    out(USAGE);
    return 0;
  }
  const apiKey = env.ANTHROPIC_API_KEY?.trim() ?? '';
  const usesClaude = cli.checkEngine !== 'languagetool';
  if (usesClaude && !cli.dryRun && !apiKey) {
    err(
      `No API key: a real run${cli.checkEngine === 'hybrid' ? ' of hybrid' : ''} needs ANTHROPIC_API_KEY in the environment (it is never printed or saved).\nTo check the dataset and the harness without spending anything: npm run eval -- --dry-run\nLanguageTool alone needs no key: npm run eval -- --engine languagetool`,
    );
    return 2;
  }
  const dataset = deps.dataset ?? loadDataset();
  const date = deps.date ?? new Date();
  out(
    cli.dryRun
      ? `Nib eval (dry run): ${dataset.length} items, prompt ${CHECK_PROMPT_VERSION}. No request is sent.`
      : cli.checkEngine === 'languagetool'
        ? `Nib eval: ${dataset.length} items through your LanguageTool server at ${cli.languageToolUrl}, mapping ${LT_MAPPING_VERSION}. Nothing goes to Anthropic; it costs nothing.`
        : `Nib eval: ${dataset.length} items, ${cli.checkEngine === 'hybrid' ? `hybrid with LanguageTool at ${cli.languageToolUrl}, ` : ''}prompt ${CHECK_PROMPT_VERSION}, model ${cli.model}. Spending cap ${formatUsd(cli.maxUsd)}.`,
  );
  let result: EvalResult;
  try {
    result = await runEval(dataset, {
      dryRun: cli.dryRun,
      arms: cli.arms,
      model: cli.model,
      effort: cli.effort,
      groups: cli.groups,
      limit: cli.limit,
      concurrency: cli.concurrency,
      maxUsd: cli.maxUsd,
      apiKey: cli.dryRun || !usesClaude ? '' : apiKey,
      checkEngine: cli.checkEngine,
      languageToolUrl: cli.languageToolUrl,
      ...(deps.engine ? { engine: deps.engine } : {}),
      ...(deps.server ? { server: deps.server } : {}),
      progress: err,
    });
  } catch (error) {
    const code = error instanceof NibError ? error.code : 'UNKNOWN';
    err(
      code.startsWith('LT_')
        ? `The eval stopped: ${code}. Is your LanguageTool server running at ${cli.languageToolUrl}? Start it as docs/USAGE.md section 8 says, or give its address with --lt-url.`
        : `The eval stopped: ${code}. Check the key and the model (npm run eval -- --help).`,
    );
    return 2;
  }
  for (const arm of result.arms) {
    out(`\n${ARM_LABELS[arm.arm]}${arm.arm === result.judged.arm ? ' (judged)' : ''}:`);
    for (const gate of arm.gates) {
      const mark = gate.pass ? 'pass' : gate.kind === 'gate' ? 'FAIL' : 'missed';
      out(`  ${mark.padEnd(6)} ${gate.name}: ${gate.value} (gate ${gate.gate})`);
    }
    out(
      `  ${result.dryRun ? 'estimated cost' : 'cost'}: ${formatUsd(result.dryRun ? arm.estimate.usd : arm.metrics.usd)}`,
    );
  }
  if (cli.dryRun) {
    const total = result.arms.reduce((sum, arm) => sum + arm.estimate.usd, 0);
    const worst = result.arms.reduce((sum, arm) => sum + arm.estimate.worstUsd, 0);
    out(
      `\nA real run would send ${result.arms.reduce((n, a) => n + a.estimate.requests, 0)} requests: about ${formatUsd(total)} (at most ${formatUsd(worst)}).`,
    );
  }
  if (cli.report) {
    const file = reportPath(result, localDate(date), deps.reportDir);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, renderReport(result, localDate(date)));
    out(`Report: ${path.relative(process.cwd(), file)}`);
  }
  out(
    result.pass
      ? 'Every gate passes.'
      : result.checkEngine === 'languagetool'
        ? "A gate fails. The gates were set for Claude's prompt: for LanguageTool they are a comparison (see the report)."
        : 'A gate fails.',
  );
  return result.pass ? 0 : 1;
}
