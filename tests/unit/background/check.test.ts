import { describe, expect, it, vi } from 'vitest';
import { createBudget } from '../../../src/background/budget';
import { createCheckCache } from '../../../src/background/cache';
import { createCheckHandlers, laneOf, ownerOf } from '../../../src/background/check';
import { createDismissStore } from '../../../src/background/dismissed';
import { createKeyStatusStore } from '../../../src/background/key-status';
import { createCheckQueue } from '../../../src/background/queue';
import type { HandlerContext } from '../../../src/background/router';
import { createSecretStore } from '../../../src/background/secrets';
import type {
  CheckRequest,
  CheckResult,
  CheckServer,
  Engine,
  ServerCheckRequest,
} from '../../../src/engine/engine';
import { MockEngine, staticScenario } from '../../../src/engine/mock';
import { NibError } from '../../../src/shared/errors';
import { createLogger } from '../../../src/shared/log';
import type { Issue, RequestOf } from '../../../src/shared/messages';
import type { CheckEngine } from '../../../src/shared/engine-settings';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const KEY = 'sk-ant-api03-GOODKEYGOODKEY_123';
const SITE = 'https://claude.ai';
const NOW = 1_800_000_000_000;

const page: HandlerContext = {
  sender: { id: 'x', url: `${SITE}/chat`, tab: { id: 7 }, frameId: 0 },
  fromExtensionPage: false,
};

const TEXT_A = 'Their going to the park tomorrow.';
const TEXT_B = 'I has a apple for lunch today.';

function checkRequest(
  paragraphs: { id: string; text: string; contextBefore?: string }[] = [
    { id: 'a', text: TEXT_A },
    { id: 'b', text: TEXT_B },
  ],
): RequestOf<'check.request'> {
  return {
    type: 'check.request',
    reqId: 'r1',
    fieldKey: 'f1',
    site: SITE,
    formality: 'neutral',
    paragraphs,
  };
}

const THEIR: Issue = {
  paragraph_id: 'a',
  original: 'Their',
  replacements: ["They're"],
  context_before: '',
  context_after: 'going',
  category: 'grammar',
  explanation: 'Use "they are" here.',
  confidence: 'high',
};
/** LanguageTool's answers (Phase 6c): the same grammar error in A, and a style hint in B. */
const LT_THEIR: Issue = {
  paragraph_id: 'a',
  original: 'Their',
  replacements: ["They're"],
  context_before: '',
  context_after: 'going',
  category: 'grammar',
  explanation: 'From LanguageTool.',
  confidence: 'high',
};
const LT_STYLE: Issue = {
  paragraph_id: 'b',
  original: 'for lunch today',
  replacements: ['for lunch'],
  context_before: 'a apple ',
  context_after: '.',
  category: 'clarity',
  explanation: 'Consider a shorter phrase.',
  confidence: 'high',
};

function ltResult(issues: Issue[]): CheckResult {
  const usage = { inTokens: 0, outTokens: 0, model: 'languagetool' };
  return { issues, usage, billed: [usage], outcome: 'ok' };
}

const HAS: Issue = {
  ...THEIR,
  paragraph_id: 'b',
  original: 'has',
  replacements: ['have'],
  context_before: 'I',
  context_after: 'a apple',
};

type CheckFn = (request: CheckRequest) => Promise<CheckResult>;
type ServerFn = (request: ServerCheckRequest) => Promise<CheckResult>;

function result(issues: Issue[], outcome: CheckResult['outcome'] = 'ok'): CheckResult {
  const usage = { inTokens: 1_000, outTokens: 100, model: 'claude-haiku-5-5' };
  return { issues, usage, billed: [usage], outcome };
}

interface Options {
  check?: CheckFn;
  /** LanguageTool's answers (Phase 6c). */
  serverCheck?: ServerFn;
  engine?: CheckEngine;
  serverUrl?: string;
  /** Chrome's access to the server (LTE-07). */
  access?: boolean;
  online?: boolean;
  key?: string | null;
  keyState?: 'valid' | 'invalid' | 'unknown';
  live?: boolean;
  paused?: boolean;
  dailyUsd?: number;
  /** Share storage.session between two setups: a service worker restart. */
  session?: ReturnType<typeof memoryStorage>;
}

async function setup(options: Options = {}) {
  const mem = memoryStorage();
  const session = options.session ?? memoryStorage();
  const net = { online: options.online ?? true };
  const secrets = createSecretStore(mem.area);
  const keyStatus = createKeyStatusStore(mem.area);
  const settings = createSettingsStore(mem.area, mem.changes);
  await settings.update((s) => ({
    ...s,
    pausedUntil: options.paused ? NOW + 60_000 : null,
    sites: { [SITE]: { live: options.live ?? true, formality: 'casual' } },
    budget: { ...s.budget, dailyUsd: options.dailyUsd ?? s.budget.dailyUsd },
    engine: {
      check: options.engine ?? 'claude',
      languageToolUrl: options.serverUrl ?? s.engine.languageToolUrl,
    },
  }));
  if (options.key !== null) await secrets.set(options.key ?? KEY);
  if (options.keyState) await keyStatus.set(options.keyState);
  const log = createLogger();
  const check = vi.fn<CheckFn>(
    options.check ??
      ((request) =>
        Promise.resolve(
          result(
            [THEIR, HAS].filter((i) => request.paragraphs.some((p) => p.id === i.paragraph_id)),
          ),
        )),
  );
  const engine = { kind: 'mock', testKey: vi.fn(), check, rewrite: vi.fn() } as unknown as Engine;
  const serverCheck = vi.fn<ServerFn>(
    options.serverCheck ??
      ((request) =>
        Promise.resolve(
          ltResult(
            [LT_THEIR, LT_STYLE].filter((i) =>
              request.paragraphs.some((p) => p.id === i.paragraph_id),
            ),
          ),
        )),
  );
  const serverTest = vi.fn<CheckServer['test']>(() =>
    Promise.resolve({ ok: true, latencyMs: 12, version: '6.8' }),
  );
  const server: CheckServer = { kind: 'languagetool', test: serverTest, check: serverCheck };
  const access = { allowed: options.access ?? true };
  const hasAccess = vi.fn((_url: string) => Promise.resolve(access.allowed));
  const budget = createBudget({ settings, area: mem.area, now: () => NOW });
  const queue = createCheckQueue({ now: () => NOW });
  const serverQueue = createCheckQueue({ now: () => NOW });
  const cache = createCheckCache({ area: session.area });
  const dismissed = createDismissStore({ area: mem.area, now: () => NOW });
  const handlers = createCheckHandlers({
    settings,
    secrets,
    keyStatus,
    engine,
    server,
    hasAccess,
    cache,
    dismissed,
    queue,
    serverQueue,
    budget,
    log,
    isOnline: () => net.online,
    now: () => NOW,
  });
  const request = (req = checkRequest(), context: HandlerContext = page) =>
    handlers['check.request'](req, context);
  const failure = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      return (error as NibError).code;
    }
    return 'no error';
  };
  return {
    handlers,
    request,
    failure,
    check,
    serverCheck,
    serverTest,
    hasAccess,
    access,
    budget,
    cache,
    dismissed,
    queue,
    serverQueue,
    log,
    mem,
    secrets,
    keyStatus,
    settings,
    net,
    session,
  };
}

describe('check.request', () => {
  it('answers each unit with its issues, found in its text', async () => {
    const { request, check } = await setup();
    const reply = await request();
    expect(check).toHaveBeenCalledTimes(1);
    const [a, b] = reply.results;
    expect(a).toMatchObject({ id: 'a', issues: [{ start: 0, end: 5, original: 'Their' }] });
    expect(b?.issues.map((i) => TEXT_B.slice(i.start, i.end))).toEqual(['has']);
    expect(reply.paused).toBeUndefined();
  });

  it("sends the site's formality and the settings' model, effort, dialect and dictionary", async () => {
    const { request, check, settings } = await setup();
    await settings.update((s) => ({ ...s, dialect: 'en-GB', dictionary: ['Nib'] }));
    await request(checkRequest([{ id: 'a', text: TEXT_A, contextBefore: 'Earlier.' }]));
    expect(check.mock.calls[0]?.[0]).toMatchObject({
      apiKey: KEY,
      model: 'claude-haiku-5-5',
      effort: 'low',
      dialect: 'en-GB',
      formality: 'casual',
      dictionary: ['Nib'],
      paragraphs: [{ id: 'a', text: TEXT_A, contextBefore: 'Earlier.' }],
    });
  });

  it('PRV-08: the engine gets the units the page sent, your dictionary and style profile, and switches; nothing else of yours', async () => {
    const { request, check, settings } = await setup();
    await settings.update((s) => ({
      ...s,
      dictionary: ['Kubernetes'],
      styleProfile: 'Short sentences.',
    }));
    await request(checkRequest([{ id: 'a', text: TEXT_A, contextBefore: 'Earlier.' }]));
    const sent = check.mock.calls[0]?.[0];
    expect(Object.keys(sent ?? {}).sort()).toEqual([
      'apiKey',
      'dialect',
      'dictionary',
      'effort',
      'formality',
      'model',
      'paragraphs',
      'signal',
      'styleProfile',
    ]);
    expect(sent?.paragraphs).toEqual([{ id: 'a', text: TEXT_A, contextBefore: 'Earlier.' }]);
    expect(sent?.dictionary).toEqual(['Kubernetes']);
    expect(sent?.styleProfile).toBe('Short sentences.');
    // Not the site, the page or the field.
    expect(JSON.stringify(sent)).not.toContain('claude.ai');
    expect(JSON.stringify(sent)).not.toContain('f1');
  });

  it('EXT-05, PRV-04: a check leaves no text on disk: answers are kept in storage.session only (incognito tabs too)', async () => {
    const { request, mem, session } = await setup();
    await request(checkRequest([{ id: 'a', text: TEXT_A }]), {
      ...page,
      sender: { ...page.sender, tab: { id: 8, incognito: true } },
    });
    const local = JSON.stringify([...mem.data.entries()]);
    for (const word of ['going', 'park', 'tomorrow', 'Their']) expect(local).not.toContain(word);
    expect(JSON.stringify([...session.data.entries()])).toContain('Their');
  });

  it('PRV-01: a site without live checking gets nothing, and nothing is sent', async () => {
    const { request, failure, check } = await setup({ live: false });
    expect(await failure(request())).toBe('FORBIDDEN');
    const other = { ...page, sender: { ...page.sender, url: 'https://news.test/a' } };
    expect(await failure(request(checkRequest(), other))).toBe('FORBIDDEN');
    expect(check).not.toHaveBeenCalled();
  });

  it("Nib's own pages (the practice page) may check", async () => {
    const { request } = await setup({ live: false });
    const own = {
      sender: { id: 'x', url: 'chrome-extension://abc/practice.html' },
      fromExtensionPage: true,
    };
    expect((await request(checkRequest(), own)).results).toHaveLength(2);
  });

  it('USR-05: while paused, nothing is checked and the reply says so', async () => {
    const { request, check } = await setup({ paused: true });
    expect(await request()).toEqual({ results: [], paused: true });
    expect(check).not.toHaveBeenCalled();
  });

  it('NET-01, NET-02: no key or a rejected key sends nothing', async () => {
    const none = await setup({ key: null });
    expect(await none.failure(none.request())).toBe('NO_KEY');
    const bad = await setup({ keyState: 'invalid' });
    expect(await bad.failure(bad.request())).toBe('BAD_KEY');
    expect(none.check).not.toHaveBeenCalled();
    expect(bad.check).not.toHaveBeenCalled();
  });

  it('LLM-05: a unit checked before is answered from the cache with the same issues, for free', async () => {
    const { request, check, budget } = await setup();
    const first = await request();
    const spent = (await budget.status()).spentTodayUsd;
    const second = await request();
    expect(second).toEqual(first);
    expect(check).toHaveBeenCalledTimes(1);
    expect((await budget.status()).spentTodayUsd).toBe(spent);
    // Only the new unit is sent.
    await request(
      checkRequest([
        { id: 'a', text: TEXT_A },
        { id: 'c', text: 'A brand new sentence here.' },
      ]),
    );
    expect(check).toHaveBeenCalledTimes(2);
    expect(check.mock.calls[1]?.[0].paragraphs.map((p) => p.id)).toEqual(['c']);
  });

  it('LLM-05: the cache key follows the formality, model and dialect', async () => {
    const { request, check, settings } = await setup();
    await request();
    await settings.update((s) => ({ ...s, dialect: 'en-GB' }));
    await request();
    await settings.update((s) => ({ ...s, models: { ...s.models, check: 'claude-sonnet-5-5' } }));
    await request();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('USR-06: categories, confidence and the dictionary are not part of the key: changing them costs nothing', async () => {
    const { request, check, settings } = await setup();
    await request();
    await settings.update((s) => ({
      ...s,
      categories: { ...s.categories, tone: false },
      minConfidence: 'medium',
      dictionary: ['Kubernetes'],
    }));
    await request();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('USR-06, LLM-03: the filters apply to cached answers too, and the drops are counted without text', async () => {
    const { request, check, settings, log } = await setup();
    expect((await request()).results.map((r) => r.issues.length)).toEqual([1, 1]);
    await settings.update((s) => ({ ...s, dictionary: ['has'] }));
    expect((await request()).results.map((r) => r.issues.length)).toEqual([1, 0]);
    await settings.update((s) => ({ ...s, categories: { ...s.categories, grammar: false } }));
    expect((await request()).results.map((r) => r.issues.length)).toEqual([0, 0]);
    expect(check).toHaveBeenCalledTimes(1);
    const diag = log.entries().filter((e) => e.event === 'diag');
    expect(diag.map((e) => e.meta)).toEqual(
      expect.arrayContaining([
        { kind: 'issues.dictionary', count: 1 },
        { kind: 'issues.category', count: 1 },
      ]),
    );
    expect(JSON.stringify(diag)).not.toContain('Their');
  });

  it('USR-02, LLM-05: a dismissed suggestion is dropped from new and cached answers alike', async () => {
    const { request, handlers, check, log } = await setup();
    const first = await request();
    const has = first.results[1]?.issues[0];
    expect(has?.original).toBe('has');
    const added = await handlers['dismiss.add']({ type: 'dismiss.add', key: has?.key ?? '' }, page);
    expect(added).toEqual({ result: 'added' });

    // From the cache: no new request, and "has" stays dismissed; "Their" stays.
    const again = await request();
    expect(check).toHaveBeenCalledTimes(1);
    expect(again.results.map((r) => r.issues.map((i) => i.original))).toEqual([['Their'], []]);
    // Diagnostics say what happened, never the key or any text.
    const logged = JSON.stringify(log.entries());
    expect(logged).toContain('dismiss.added');
    expect(logged).toContain('issues.dismissed');
    expect(logged).not.toContain(has?.key ?? '-');
    expect(logged).not.toContain('has a apple');
  });

  it('USR-02: dismissing again renews it', async () => {
    const { handlers } = await setup();
    const add = () => handlers['dismiss.add']({ type: 'dismiss.add', key: 'iabc123' }, page);
    expect(await add()).toEqual({ result: 'added' });
    expect(await add()).toEqual({ result: 'exists' });
  });

  it('USR-03: a word added to the dictionary while the check is out applies to its answer', async () => {
    let release: (() => void) | null = null;
    const { request, settings } = await setup({
      check: (req) =>
        new Promise((resolve) => {
          release = () =>
            resolve(
              result(
                [THEIR, HAS].filter((i) => req.paragraphs.some((p) => p.id === i.paragraph_id)),
              ),
            );
        }),
    });
    const answer = request();
    await vi.waitFor(() => expect(release).not.toBeNull());
    await settings.update((s) => ({ ...s, dictionary: ['has'] }));
    (release as unknown as () => void)();
    expect((await answer).results.map((r) => r.issues.length)).toEqual([1, 0]);
  });

  it('NET-05: offline, nothing new is sent; units already checked are still answered', async () => {
    const { request, failure, check, net } = await setup();
    await request(checkRequest([{ id: 'a', text: TEXT_A }]));
    net.online = false;
    expect(await failure(request())).toBe('OFFLINE');
    expect(check).toHaveBeenCalledTimes(1);
    const cached = await request(checkRequest([{ id: 'a', text: TEXT_A }]));
    expect(cached.results[0]?.issues).toHaveLength(1);
  });

  it('NET-07: at the daily cap live checks stop with BUDGET_EXCEEDED; cached units cost nothing', async () => {
    const { request, failure, check, budget, settings } = await setup();
    await request(checkRequest([{ id: 'a', text: TEXT_A }]));
    await settings.update((s) => ({ ...s, budget: { ...s.budget, dailyUsd: 0 } }));
    expect((await budget.status()).state).toBe('stop');
    expect(await failure(request())).toBe('BUDGET_EXCEEDED');
    expect(check).toHaveBeenCalledTimes(1);
    // A unit already checked is still answered from the cache.
    expect(
      (await request(checkRequest([{ id: 'a', text: TEXT_A }]))).results[0]?.issues,
    ).toHaveLength(1);
  });

  it("records every billed attempt in the day's usage", async () => {
    const { request, budget } = await setup();
    await request();
    const status = await budget.status();
    expect(status.spentTodayUsd).toBeCloseTo((1_000 * 0.1 + 100 * 0.5) / 1e6, 10);
  });

  it('LLM-08: a refusal gives no issues, is cached so it is not retried, and is logged without text', async () => {
    const { request, check, log } = await setup({
      check: () => Promise.resolve(result([], 'refusal')),
    });
    const reply = await request();
    expect(reply.results.map((r) => r.issues)).toEqual([[], []]);
    await request();
    expect(check).toHaveBeenCalledTimes(1);
    expect(log.entries().some((e) => e.event === 'engine.error' && e.meta.code === 'REFUSED')).toBe(
      true,
    );
  });

  it('LLM-07: an invalid answer gives no issues, is not cached, and goes to the diagnostics without text', async () => {
    const { request, check, log } = await setup({
      check: () => Promise.resolve(result([], 'invalid')),
    });
    expect((await request()).results.map((r) => r.issues)).toEqual([[], []]);
    await request();
    expect(check).toHaveBeenCalledTimes(2);
    const entry = log.entries().find((e) => e.event === 'engine.error');
    expect(entry?.meta).toEqual({ kind: 'check', code: 'BAD_RESPONSE' });
    expect(JSON.stringify(log.entries())).not.toContain('Their');
  });

  it('max_tokens: the batch is split in two and each half sent once', async () => {
    const { request, check } = await setup({
      check: (req) =>
        Promise.resolve(
          req.paragraphs.length > 1
            ? result([], 'truncated')
            : result([THEIR, HAS].filter((i) => i.paragraph_id === req.paragraphs[0]?.id)),
        ),
    });
    const reply = await request();
    expect(check.mock.calls.map((c) => c[0].paragraphs.map((p) => p.id))).toEqual([
      ['a', 'b'],
      ['a'],
      ['b'],
    ]);
    expect(reply.results.map((r) => r.issues.length)).toEqual([1, 1]);
  });

  it('max_tokens again after the split: that half gets no issues and is not paid for again', async () => {
    const { request, check } = await setup({
      check: () => Promise.resolve(result([], 'truncated')),
    });
    expect((await request()).results.map((r) => r.issues)).toEqual([[], []]);
    expect(check).toHaveBeenCalledTimes(3);
    await request();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('NET-09: a request too large for the API is split and retried; one unit alone fails clearly', async () => {
    const { request, failure, check } = await setup({
      check: (req) =>
        req.paragraphs.length > 1
          ? Promise.reject(new NibError('TOO_LARGE'))
          : Promise.resolve(result([])),
    });
    expect((await request()).results).toHaveLength(2);
    expect(check).toHaveBeenCalledTimes(3);
    const single = await setup({ check: () => Promise.reject(new NibError('TOO_LARGE')) });
    expect(await single.failure(single.request(checkRequest([{ id: 'a', text: TEXT_A }])))).toBe(
      'TOO_LARGE',
    );
    expect(await failure(single.request(checkRequest([{ id: 'a', text: TEXT_A }])))).toBe(
      'TOO_LARGE',
    );
  });

  it('NET-04: other engine errors reach the content script as their code', async () => {
    const { request, failure } = await setup({
      check: () => Promise.reject(new NibError('OVERLOADED')),
    });
    expect(await failure(request())).toBe('OVERLOADED');
  });

  it('EXT-01, TIM-13: answers live in storage.session, so a restarted worker reuses them for free', async () => {
    const first = await setup();
    const before = await first.request();
    const restarted = await setup({ session: first.session });
    expect(await restarted.request()).toEqual(before);
    expect(restarted.check).not.toHaveBeenCalled();
  });

  it('works with the mock engine of the E2E build: scripted issues found by their text', async () => {
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    await settings.update((s) => ({
      ...s,
      sites: { [SITE]: { live: true, formality: 'neutral' } },
    }));
    const secrets = createSecretStore(mem.area);
    await secrets.set(KEY);
    const mock = new MockEngine(
      staticScenario({ check: { issues: [{ ...THEIR, paragraph_id: undefined }] } }),
    );
    const live = createCheckHandlers({
      settings,
      secrets,
      keyStatus: createKeyStatusStore(mem.area),
      engine: mock,
      server: { kind: 'languagetool', test: vi.fn(), check: vi.fn() },
      hasAccess: () => Promise.resolve(true),
      cache: createCheckCache(),
      dismissed: createDismissStore({ area: mem.area }),
      queue: createCheckQueue(),
      serverQueue: createCheckQueue(),
      budget: createBudget({ settings, area: mem.area }),
      log: createLogger(),
      isOnline: () => true,
    });
    const reply = await live['check.request'](checkRequest(), page);
    expect(reply.results.map((r) => r.issues.map((i) => i.original))).toEqual([['Their'], []]);
  });
});

describe('LanguageTool and hybrid (Phase 6c)', () => {
  /** Claude's answer in hybrid tests: its grammar issue in B, and a word choice in B. */
  const LUNCH: Issue = {
    ...HAS,
    original: 'lunch',
    replacements: ['dinner'],
    context_before: 'apple for',
    context_after: 'today',
    category: 'word_choice',
    explanation: 'From Claude.',
    confidence: 'high',
  };
  const claudeHybrid: CheckFn = (request) =>
    Promise.resolve(
      result(
        [THEIR, HAS, LUNCH].filter((i) => request.paragraphs.some((p) => p.id === i.paragraph_id)),
      ),
    );
  const shown = (reply: { results: { issues: { original: string; explanation: string }[] }[] }) =>
    reply.results.map((r) => r.issues.map((i) => `${i.original}: ${i.explanation}`));

  it('LTE-01: LanguageTool needs no key: the check is answered and Claude gets nothing', async () => {
    const { request, check, serverCheck } = await setup({ engine: 'languagetool', key: null });
    const reply = await request(
      checkRequest([
        { id: 'a', text: TEXT_A },
        { id: 'b', text: TEXT_B, contextBefore: 'Earlier.' },
      ]),
    );
    expect(shown(reply)).toEqual([
      ['Their: From LanguageTool.'],
      ['for lunch today: Consider a shorter phrase.'],
    ]);
    expect(check).not.toHaveBeenCalled();
    expect(serverCheck).toHaveBeenCalledTimes(1);
    expect(serverCheck.mock.calls[0]?.[0]).toMatchObject({
      serverUrl: 'http://localhost:8081',
      dialect: 'en-US',
      formality: 'casual',
      paragraphs: [
        { id: 'a', text: TEXT_A },
        { id: 'b', text: TEXT_B, contextBefore: 'Earlier.' },
      ],
    });
    // A rejected key doesn't matter either.
    const rejected = await setup({ engine: 'languagetool', keyState: 'invalid' });
    expect((await rejected.request()).results).toHaveLength(2);
    expect(rejected.check).not.toHaveBeenCalled();
  });

  it("LTE-07: without Chrome's access to the server nothing is sent: LT_NO_ACCESS", async () => {
    const { request, failure, serverCheck, hasAccess, access } = await setup({
      engine: 'languagetool',
      access: false,
      serverUrl: 'http://127.0.0.1:8010',
    });
    expect(await failure(request())).toBe('LT_NO_ACCESS');
    expect(serverCheck).not.toHaveBeenCalled();
    expect(hasAccess).toHaveBeenCalledWith('http://127.0.0.1:8010');
    // Allowed in Options: the next pause checks.
    access.allowed = true;
    expect((await request()).results[0]?.issues).toHaveLength(1);
  });

  it('LTE-02 to LTE-06: a LanguageTool error is the check’s error, and nothing is cached', async () => {
    let fail = true;
    const { request, failure, serverCheck } = await setup({
      engine: 'languagetool',
      serverCheck: () =>
        fail
          ? Promise.reject(new NibError('LT_UNREACHABLE'))
          : Promise.resolve(ltResult([LT_THEIR])),
    });
    expect(await failure(request())).toBe('LT_UNREACHABLE');
    fail = false;
    expect(shown(await request())).toEqual([['Their: From LanguageTool.'], []]);
    expect(serverCheck).toHaveBeenCalledTimes(2);
  });

  it('LTE-17: LanguageTool checks are recorded at $0 under LanguageTool, and a spent budget doesn’t stop them', async () => {
    const { request, budget, serverCheck } = await setup({ engine: 'languagetool', dailyUsd: 0 });
    expect((await budget.status()).state).toBe('stop');
    await request();
    expect(serverCheck).toHaveBeenCalledTimes(1);
    const day = Object.values((await budget.usage()).days)[0];
    expect(day).toMatchObject({ usd: 0, checks: 1, requests: 1 });
    expect(day?.models).toEqual({
      languagetool: { usd: 0, requests: 1, inTokens: 0, outTokens: 0 },
    });
  });

  it('LTE-18: offline, a server on this computer keeps checking; one elsewhere waits', async () => {
    const local = await setup({ engine: 'languagetool', online: false });
    expect((await local.request()).results[0]?.issues).toHaveLength(1);
    const remote = await setup({
      engine: 'languagetool',
      online: false,
      serverUrl: 'https://lt.example.com',
    });
    expect(await remote.failure(remote.request())).toBe('OFFLINE');
    expect(remote.serverCheck).not.toHaveBeenCalled();
  });

  it('LTE-16: hybrid keeps correctness from LanguageTool and the rest from Claude', async () => {
    const { request, check, serverCheck } = await setup({ engine: 'hybrid', check: claudeHybrid });
    const reply = await request();
    // A: LanguageTool's grammar, not Claude's. B: Claude's word choice; Claude's
    // grammar and LanguageTool's clarity hint are dropped.
    expect(shown(reply)).toEqual([['Their: From LanguageTool.'], ['lunch: From Claude.']]);
    expect(check).toHaveBeenCalledTimes(1);
    expect(serverCheck).toHaveBeenCalledTimes(1);
    // Both are cached on their own: the same text again costs nothing.
    expect(shown(await request())).toEqual(shown(reply));
    expect(check).toHaveBeenCalledTimes(1);
    expect(serverCheck).toHaveBeenCalledTimes(1);
  });

  it('LTE-16: without a usable key, at the cap or offline, hybrid shows LanguageTool’s half alone', async () => {
    for (const options of [
      { key: null },
      { keyState: 'invalid' as const },
      { dailyUsd: 0 },
      { online: false },
    ]) {
      const { request, check, serverCheck } = await setup({
        engine: 'hybrid',
        check: claudeHybrid,
        ...options,
      });
      expect(shown(await request()), JSON.stringify(options)).toEqual([
        ['Their: From LanguageTool.'],
        [],
      ]);
      expect(check).not.toHaveBeenCalled();
      expect(serverCheck).toHaveBeenCalledTimes(1);
    }
  });

  it("LTE-16: Claude's half failing leaves LanguageTool's issues; the code is logged without text", async () => {
    const { request, log } = await setup({
      engine: 'hybrid',
      check: () => Promise.reject(new NibError('OVERLOADED')),
    });
    expect(shown(await request())).toEqual([['Their: From LanguageTool.'], []]);
    const entries = log.entries().filter((e) => e.event === 'engine.error');
    expect(entries.map((e) => e.meta)).toContainEqual({ kind: 'check.hybrid', code: 'OVERLOADED' });
    expect(JSON.stringify(log.entries())).not.toContain(TEXT_A);
    // Anything that isn't a Nib error is logged as UNKNOWN.
    const odd = await setup({ engine: 'hybrid', check: () => Promise.reject(new Error('odd')) });
    await odd.request();
    expect(odd.log.entries().map((e) => e.meta)).toContainEqual({
      kind: 'check.hybrid',
      code: 'UNKNOWN',
    });
  });

  it("LTE-16: LanguageTool failing fails the check; Claude's answer is kept, so it isn't paid for twice", async () => {
    let fail = true;
    const { request, failure, check } = await setup({
      engine: 'hybrid',
      check: claudeHybrid,
      serverCheck: (req) =>
        fail
          ? Promise.reject(new NibError('LT_TIMEOUT'))
          : Promise.resolve(
              ltResult(
                [LT_THEIR].filter((i) => req.paragraphs.some((p) => p.id === i.paragraph_id)),
              ),
            ),
    });
    expect(await failure(request())).toBe('LT_TIMEOUT');
    expect(check).toHaveBeenCalledTimes(1);
    fail = false;
    expect(shown(await request())).toEqual([
      ['Their: From LanguageTool.'],
      ['lunch: From Claude.'],
    ]);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('LTE-21: the next check uses the engine the settings name; answers are cached per engine and address', async () => {
    const { request, check, serverCheck, settings } = await setup();
    const use = (engine: CheckEngine, url = 'http://localhost:8081') =>
      settings.update((s) => ({ ...s, engine: { check: engine, languageToolUrl: url } }));
    expect(shown(await request())[0]).toEqual(['Their: Use "they are" here.']);
    await use('languagetool');
    expect(shown(await request())[0]).toEqual(['Their: From LanguageTool.']);
    expect([check.mock.calls.length, serverCheck.mock.calls.length]).toEqual([1, 1]);
    // Back to Claude, and back to LanguageTool: both answered from the cache.
    await use('claude');
    await request();
    await use('languagetool');
    await request();
    expect([check.mock.calls.length, serverCheck.mock.calls.length]).toEqual([1, 1]);
    // Another server is asked again, at its own address.
    await use('languagetool', 'http://localhost:8010');
    await request();
    expect(serverCheck).toHaveBeenCalledTimes(2);
    expect(serverCheck.mock.calls[1]?.[0].serverUrl).toBe('http://localhost:8010');
    // Hybrid reuses both engines' answers.
    await use('hybrid');
    await request();
    expect([check.mock.calls.length, serverCheck.mock.calls.length]).toEqual([1, 2]);
  });

  it("LTE-06: LanguageTool's queue backs off on its own; Claude's checks go on", async () => {
    const { request, failure, serverQueue, queue, settings, check } = await setup({
      engine: 'languagetool',
      serverCheck: () => Promise.reject(new NibError('RATE_LIMITED')),
    });
    expect(await failure(request())).toBe('RATE_LIMITED');
    expect(serverQueue.state().backoffUntil).toBeGreaterThan(NOW);
    expect(queue.state().backoffUntil).toBe(0);
    await settings.update((s) => ({ ...s, engine: { ...s.engine, check: 'claude' } }));
    expect((await request()).results).toHaveLength(2);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("TIM-09: a cancel stops the field's LanguageTool check too", async () => {
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    const { handlers, request, failure } = await setup({
      engine: 'languagetool',
      serverCheck: ({ signal }) =>
        new Promise((_resolve, reject) => {
          started();
          signal?.addEventListener('abort', () => reject(new NibError('ABORTED')));
        }),
    });
    const pending = failure(request());
    await running;
    expect(await handlers['check.cancel']({ type: 'check.cancel', fieldKey: 'f1' }, page)).toEqual({
      cancelled: 1,
    });
    expect(await pending).toBe('ABORTED');
  });
});

describe('check.cancel', () => {
  it("TIM-09: stops the field's running check; the request fails with ABORTED", async () => {
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    const { handlers, request, failure } = await setup({
      check: ({ signal }) =>
        new Promise((_resolve, reject) => {
          started();
          signal?.addEventListener('abort', () => reject(new NibError('ABORTED')));
        }),
    });
    const pending = failure(request());
    await running;
    expect(await handlers['check.cancel']({ type: 'check.cancel', fieldKey: 'f1' }, page)).toEqual({
      cancelled: 1,
    });
    expect(await pending).toBe('ABORTED');
    // Another frame's field with the same key is not touched.
    expect(
      await handlers['check.cancel'](
        { type: 'check.cancel', fieldKey: 'f1' },
        { ...page, sender: { ...page.sender, frameId: 3 } },
      ),
    ).toEqual({ cancelled: 0 });
  });
});

describe('TIM-09: a cancel while the request is still being prepared', () => {
  it('stops it before it reaches the engine; the next request goes ahead', async () => {
    const { handlers, request, failure, check, settings } = await setup();
    // The request is still reading the settings when the cancel arrives.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const get = settings.get.bind(settings);
    const slow = vi.spyOn(settings, 'get').mockImplementationOnce(async () => {
      await held;
      return get();
    });
    const pending = failure(request());
    expect(await handlers['check.cancel']({ type: 'check.cancel', fieldKey: 'f1' }, page)).toEqual({
      cancelled: 0,
    });
    release();
    expect(await pending).toBe('ABORTED');
    expect(check).not.toHaveBeenCalled();
    slow.mockRestore();

    // A later request on the same field is not affected; nor is another field.
    const reply = await request();
    expect(reply.results).toHaveLength(2);
    expect(check).toHaveBeenCalledTimes(1);
    await handlers['check.cancel']({ type: 'check.cancel', fieldKey: 'f1' }, page);
    expect((await request({ ...checkRequest(), fieldKey: 'f2' })).results).toHaveLength(2);
  });
});

describe('lanes', () => {
  it('one owner per tab and one lane per tab, frame and field', () => {
    expect(ownerOf({ tab: { id: 4 } })).toBe('tab:4');
    expect(ownerOf({})).toBe('tab:none');
    expect(laneOf({ tab: { id: 4 }, frameId: 2 }, 'f')).toBe('tab:4:2:f');
    expect(laneOf({ tab: { id: 4 } }, 'f')).toBe('tab:4:0:f');
  });
});

describe('server.test (Options → Test connection, Phase 6c)', () => {
  const extensionPage: HandlerContext = { sender: { id: 'x' }, fromExtensionPage: true };

  it('sends the test to the address, and logs whether it is local, never the address (LTE-20)', async () => {
    const { handlers, serverTest, log } = await setup();
    const reply = await handlers['server.test'](
      { type: 'server.test', url: 'http://localhost:8081' },
      extensionPage,
    );
    expect(reply).toEqual({ ok: true, latencyMs: 12, version: '6.8' });
    expect(serverTest).toHaveBeenCalledWith('http://localhost:8081');
    const logged = JSON.stringify(log.entries());
    expect(logged).toContain('languagetool.test');
    expect(logged).not.toContain('localhost');
  });

  it("LTE-07: without Chrome's access it answers LT_NO_ACCESS and sends nothing", async () => {
    const { handlers, serverTest } = await setup({ access: false });
    const reply = await handlers['server.test'](
      { type: 'server.test', url: 'http://localhost:8081' },
      extensionPage,
    );
    expect(reply).toEqual({ ok: false, code: 'LT_NO_ACCESS' });
    expect(serverTest).not.toHaveBeenCalled();
  });

  it('LTE-18: offline, a server on another computer is not tried; one on this computer is', async () => {
    const { handlers, serverTest } = await setup({ online: false });
    expect(
      await handlers['server.test'](
        { type: 'server.test', url: 'https://lt.example.org' },
        extensionPage,
      ),
    ).toEqual({ ok: false, code: 'OFFLINE' });
    expect(serverTest).not.toHaveBeenCalled();
    expect(
      await handlers['server.test'](
        { type: 'server.test', url: 'http://127.0.0.1:8081' },
        extensionPage,
      ),
    ).toMatchObject({ ok: true });
  });

  it('a failed test passes its code on', async () => {
    const { handlers, serverTest, log } = await setup();
    serverTest.mockResolvedValueOnce({ ok: false, code: 'LT_UNREACHABLE' });
    expect(
      await handlers['server.test'](
        { type: 'server.test', url: 'http://localhost:8081' },
        extensionPage,
      ),
    ).toEqual({ ok: false, code: 'LT_UNREACHABLE' });
    expect(JSON.stringify(log.entries())).toContain('LT_UNREACHABLE');
  });
});
