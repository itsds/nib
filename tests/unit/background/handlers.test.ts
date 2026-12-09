import { describe, expect, it, vi } from 'vitest';
import { issueKey } from '../../../src/core/issues';
import { createBudget } from '../../../src/background/budget';
import { createHandlers, type HandlerDeps } from '../../../src/background/handlers';
import { createKeyStatusStore } from '../../../src/background/key-status';
import type { Handler } from '../../../src/background/router';
import { createSecretStore } from '../../../src/background/secrets';
import type { SiteRegistry } from '../../../src/background/sites';
import type { Engine, TestKeyResult } from '../../../src/engine/engine';
import { createLogger } from '../../../src/shared/log';
import { MAX_DICTIONARY_ENTRIES } from '../../../src/shared/constants';
import {
  type KeyState,
  REQUEST_ACCESS,
  type RequestType,
  requestSchema,
} from '../../../src/shared/messages';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const GOOD = 'sk-ant-api03-GOODKEYGOODKEY_123';
const BAD = 'sk-ant-api03-BADKEYBADKEY_456';
const ctx = { sender: { id: 'x' }, fromExtensionPage: true };
const NOW_DEC_7 = new Date(2026, 11, 7, 12).getTime();

function setup(
  options: { online?: boolean; result?: (key: string) => TestKeyResult; savedKey?: string } = {},
) {
  const mem = memoryStorage();
  const secrets = createSecretStore(mem.area);
  const keyStatus = createKeyStatusStore(mem.area);
  const settings = createSettingsStore(mem.area, mem.changes);
  const log = createLogger();
  const states: KeyState[] = [];
  const testKey = vi.fn(({ apiKey }: { apiKey: string }) =>
    Promise.resolve(
      options.result?.(apiKey) ??
        (apiKey === GOOD
          ? ({ ok: true, latencyMs: 42, usage: null } as const)
          : ({ ok: false, code: 'BAD_KEY', field: null } as const)),
    ),
  );
  const engine = { kind: 'mock', testKey, check: vi.fn(), rewrite: vi.fn() } as unknown as Engine;
  const deps: HandlerDeps = {
    secrets,
    keyStatus,
    settings,
    engine,
    log,
    isOnline: () => options.online ?? true,
    onKeyStateChange: (state) => {
      states.push(state);
      return Promise.resolve();
    },
  };
  const handlers = createHandlers(deps);
  function call<T extends RequestType>(type: T, extra: Record<string, unknown> = {}) {
    const handler = handlers[type] as Handler<T>;
    return handler({ type, ...extra } as never, ctx);
  }
  const ready = options.savedKey ? secrets.set(options.savedKey) : Promise.resolve();
  return { call, mem, secrets, keyStatus, settings, log, states, testKey, ready };
}

describe('key handlers', () => {
  it('NET-01: with no key, status is "missing"', async () => {
    const { call } = setup();
    expect(await call('key.status')).toEqual({ state: 'missing' });
  });

  it('NET-01: testing with no key returns NO_KEY and sends nothing', async () => {
    const { call, testKey, states } = setup();
    expect(await call('key.test')).toEqual({
      ok: false,
      code: 'NO_KEY',
      field: null,
      saved: false,
    });
    expect(testKey).not.toHaveBeenCalled();
    expect(states).toEqual([]); // nothing changed: the badge already shows "!" from startup
  });

  it('NET-05: offline, the test makes no request and says OFFLINE', async () => {
    const { call, testKey, secrets } = setup({ online: false });
    expect(await call('key.test', { apiKey: GOOD })).toEqual({
      ok: false,
      code: 'OFFLINE',
      field: null,
      saved: false,
    });
    expect(testKey).not.toHaveBeenCalled();
    expect(await secrets.get()).toBeNull();
  });

  it('a working typed key is saved and marked valid', async () => {
    const { call, secrets, states, testKey } = setup();
    expect(await call('key.test', { apiKey: GOOD })).toEqual({
      ok: true,
      saved: true,
      latencyMs: 42,
    });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'valid' });
    expect(states.at(-1)).toBe('valid');
    expect(testKey).toHaveBeenCalledWith({
      apiKey: GOOD,
      models: { check: 'claude-haiku-5-5', rewrite: 'claude-opus-5-5' },
    });
  });

  it('LLM-09: the test uses the model IDs from settings', async () => {
    const { call, settings, testKey } = setup();
    await settings.update((s) => ({
      ...s,
      models: { check: 'claude-haiku-9', rewrite: 'claude-opus-9' },
    }));
    await call('key.test', { apiKey: GOOD });
    expect(testKey).toHaveBeenCalledWith({
      apiKey: GOOD,
      models: { check: 'claude-haiku-9', rewrite: 'claude-opus-9' },
    });
  });

  it('LLM-09: an unknown model saves the working key and names the model field', async () => {
    const { call, secrets } = setup({
      result: () => ({ ok: false, code: 'BAD_MODEL', field: 'rewrite' }),
    });
    expect(await call('key.test', { apiKey: GOOD })).toEqual({
      ok: false,
      code: 'BAD_MODEL',
      field: 'rewrite',
      saved: true,
    });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'valid' });
  });

  it('NET-02: a rejected typed key is not saved and leaves the saved key alone', async () => {
    const { call, secrets, ready } = setup({ savedKey: GOOD });
    await ready;
    expect(await call('key.test', { apiKey: BAD })).toEqual({
      ok: false,
      code: 'BAD_KEY',
      field: null,
      saved: false,
    });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'unknown' });
  });

  it('NET-02: a rejected saved key is marked invalid (the badge shows "!")', async () => {
    const { call, states, ready } = setup({ savedKey: BAD });
    await ready;
    expect(await call('key.test')).toMatchObject({ ok: false, code: 'BAD_KEY', saved: false });
    expect(await call('key.status')).toEqual({ state: 'invalid' });
    expect(states.at(-1)).toBe('invalid');
  });

  it('NET-08: a billing problem is reported and the key is not saved', async () => {
    const { call, secrets } = setup({
      result: () => ({ ok: false, code: 'BILLING', field: null }),
    });
    expect(await call('key.test', { apiKey: GOOD })).toMatchObject({
      ok: false,
      code: 'BILLING',
      saved: false,
    });
    expect(await secrets.get()).toBeNull();
  });

  it('testing the saved key does not save it again', async () => {
    const { call, ready, mem } = setup({ savedKey: GOOD });
    await ready;
    const set = vi.spyOn(mem.area, 'set');
    expect(await call('key.test')).toEqual({ ok: true, saved: false, latencyMs: 42 });
    expect(set.mock.calls.flatMap((c) => Object.keys(c[0]))).toEqual(['nib.keyStatus']);
  });

  it('key.set saves without testing; key.clear removes the key', async () => {
    const { call, secrets, states } = setup();
    expect(await call('key.set', { apiKey: GOOD })).toEqual({ saved: true });
    expect(await secrets.get()).toBe(GOOD);
    expect(await call('key.status')).toEqual({ state: 'unknown' });
    expect(await call('key.clear')).toEqual({ cleared: true });
    expect(await secrets.get()).toBeNull();
    expect(await call('key.status')).toEqual({ state: 'missing' });
    expect(states).toEqual(['unknown', 'missing']);
  });

  it('PRV-09: "Remove saved key" leaves no trace of the key in storage', async () => {
    const { call, mem } = setup();
    await call('key.set', { apiKey: GOOD });
    expect(JSON.stringify([...mem.data.entries()])).toContain(GOOD);
    await call('key.clear');
    expect(JSON.stringify([...mem.data.entries()])).not.toContain(GOOD);
  });

  it('PRV-03: no response, log entry or settings value ever contains the key', async () => {
    const { call, log, settings, ready } = setup({ savedKey: GOOD });
    await ready;
    const responses = [
      await call('key.status'),
      await call('key.test'),
      await call('key.test', { apiKey: GOOD }),
      await call('key.test', { apiKey: BAD }),
      await call('key.set', { apiKey: GOOD }),
      await call('diag.event', { event: 'diag', meta: { kind: GOOD, model: GOOD, text: GOOD } }),
      await call('key.clear'),
    ];
    const everything = JSON.stringify({
      responses,
      log: log.entries(),
      settings: await settings.get(),
    });
    expect(everything).not.toContain('GOODKEY');
    expect(everything).not.toContain('BADKEY');
  });

  it('diag.event records sanitized metadata only', async () => {
    const { call, log } = setup();
    expect(await call('diag.event', { event: 'command', meta: { ms: 5, text: 'hello' } })).toEqual({
      recorded: true,
    });
    expect(log.entries().at(-1)).toMatchObject({ event: 'command', meta: { ms: 5 } });
    expect(JSON.stringify(log.entries())).not.toContain('hello');
  });

  it('PRV-04: diag.list returns the events, metadata only; diag.clear empties them (task 4.7)', async () => {
    const { call, log } = setup();
    await call('diag.event', { event: 'command', meta: { ms: 5, text: 'Dear Sam' } });
    const listed = (await call('diag.list', {})) as { entries: { event: string }[] };
    expect(listed.entries.at(-1)).toMatchObject({ event: 'command', meta: { ms: 5 } });
    expect(JSON.stringify(listed)).not.toContain('Dear Sam');
    expect(await call('diag.clear', {})).toEqual({ cleared: true });
    expect(log.entries()).toEqual([]);
  });

  it('works without a key-state listener', async () => {
    const mem = memoryStorage();
    const handlers = createHandlers({
      secrets: createSecretStore(mem.area),
      keyStatus: createKeyStatusStore(mem.area),
      settings: createSettingsStore(mem.area, mem.changes),
      engine: {} as Engine,
      log: createLogger(),
      isOnline: () => true,
    });
    await expect(handlers['key.clear']?.({ type: 'key.clear' }, ctx)).resolves.toEqual({
      cleared: true,
    });
  });
});

describe('content and popup handlers', () => {
  const NOW = 1_800_000_000_000;

  function withSites(sites: Partial<SiteRegistry> = {}, extra: Partial<HandlerDeps> = {}) {
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    const secrets = createSecretStore(mem.area);
    const opened: string[] = [];
    const enable = vi.fn(() => Promise.resolve(true));
    const disable = vi.fn(() => Promise.resolve());
    const registry = { enable, disable, ...sites } as unknown as SiteRegistry;
    const handlers = createHandlers({
      secrets,
      keyStatus: createKeyStatusStore(mem.area),
      settings,
      engine: {} as Engine,
      log: createLogger(),
      isOnline: () => true,
      sites: registry,
      openOptions: (section) => {
        opened.push(section ? `options#${section}` : 'options');
        return Promise.resolve();
      },
      now: () => NOW,
      ...extra,
    });
    return { handlers, settings, secrets, enable, disable, opened };
  }

  const fromPage = (url: string) => ({ sender: { id: 'x', url }, fromExtensionPage: false });

  it("NET-07: budget.status reports today's spend from the budget", async () => {
    const mem = memoryStorage();
    const base = {
      secrets: createSecretStore(mem.area),
      keyStatus: createKeyStatusStore(mem.area),
      settings: createSettingsStore(mem.area, mem.changes),
      engine: {} as Engine,
      log: createLogger(),
      isOnline: () => true,
    };
    const status = {
      spentTodayUsd: 0.85,
      capUsd: 1,
      spentMonthUsd: 2,
      monthlyCapUsd: 10,
      state: 'warn' as const,
      limit: 'day' as const,
    };
    const budget = {
      status: () => Promise.resolve(status),
      count: vi.fn(() => Promise.resolve()),
      usage: () => Promise.resolve({ days: {}, months: {} }),
    };
    const handlers = createHandlers({ ...base, budget });
    expect(
      await handlers['budget.status']?.({ type: 'budget.status' }, fromPage('https://a.test/')),
    ).toEqual(status);
    await expect(
      createHandlers(base)['budget.status']?.(
        { type: 'budget.status' },
        fromPage('https://a.test/'),
      ),
    ).rejects.toThrow('no budget');
  });

  it('task 4.6: usage.accepted adds a count; usage.get returns the stored numbers', async () => {
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    const budget = createBudget({ settings, area: mem.area, now: () => NOW_DEC_7 });
    const handlers = createHandlers({
      secrets: createSecretStore(mem.area),
      keyStatus: createKeyStatusStore(mem.area),
      settings,
      engine: {} as Engine,
      log: createLogger(),
      isOnline: () => true,
      budget,
    });
    expect(
      await handlers['usage.accepted']?.(
        { type: 'usage.accepted', count: 3 },
        fromPage('https://a.test/'),
      ),
    ).toEqual({ recorded: true });
    const usage = await handlers['usage.get']?.({ type: 'usage.get' }, fromPage('https://a.test/'));
    expect(usage?.days['2026-12-07']).toMatchObject({ accepted: 3, usd: 0, checks: 0 });
  });

  it('PRV-01: content.config tells a content script on a site that is not enabled', async () => {
    const { handlers } = withSites();
    const config = await handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://news.test/article'),
    );
    expect(config).toEqual({
      siteEnabled: false,
      showBadge: true,
      paused: false,
      theme: 'auto',
      keyState: 'missing',
      checkerNoticeShown: false,
    });
  });

  it('FLD-20: notice.shown records the one-time notice, and content.config reports it', async () => {
    const { handlers, settings } = withSites();
    expect(
      await handlers['notice.shown']?.(
        { type: 'notice.shown', notice: 'other-checker' },
        fromPage('https://mail.test/'),
      ),
    ).toEqual({ recorded: true });
    expect((await settings.get()).ui.checkerNoticeShown).toBe(true);
    const config = await handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://mail.test/'),
    );
    expect(config?.checkerNoticeShown).toBe(true);
  });

  it('content.config reports an enabled site, pause and key state, and never the key (PRV-03)', async () => {
    const { handlers, settings, secrets } = withSites();
    await secrets.set(GOOD);
    await settings.update((s) => ({
      ...s,
      pausedUntil: NOW + 1000,
      sites: { 'https://claude.ai': { live: true, formality: 'casual' } },
    }));
    const config = await handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://claude.ai/new'),
    );
    expect(config).toMatchObject({ siteEnabled: true, paused: true, keyState: 'unknown' });
    expect(JSON.stringify(config)).not.toContain('GOODKEY');
  });

  it('USR-05, PRV-01: content.config gives an enabled site its live settings and the pause end; a site that is not enabled gets none', async () => {
    const { handlers, settings } = withSites();
    await settings.update((s) => ({
      ...s,
      pausedUntil: NOW + 1000,
      sites: {
        'https://claude.ai': { live: true, formality: 'casual' },
        'https://mail.test': { live: false, formality: 'formal' },
      },
    }));
    const claude = await handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://claude.ai/new'),
    );
    expect(claude?.live).toEqual({
      on: true,
      formality: 'casual',
      pausedUntil: NOW + 1000,
      debounceMs: 800,
      hoverDelayMs: 250,
      hideSpellcheck: false,
      needsKey: true,
      needsNetwork: true,
    });
    const mail = await handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://mail.test/'),
    );
    expect(mail?.live).toMatchObject({ on: false, formality: 'formal' });
    const other = await handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://news.test/'),
    );
    expect(other && 'live' in other).toBe(false);
  });

  it('LTE-01, LTE-18, LTE-20: content.config says whether the engine needs a key and a connection, never the server address', async () => {
    const { handlers, settings } = withSites();
    const site = { 'https://claude.ai': { live: true, formality: 'neutral' as const } };
    const live = async () =>
      (
        await handlers['content.config']?.(
          { type: 'content.config' },
          fromPage('https://claude.ai/new'),
        )
      )?.live;
    const cases = [
      ['languagetool', 'http://localhost:8081', false, false],
      ['hybrid', 'http://127.0.0.1:8010', false, false],
      ['hybrid', 'https://lt.example.org', false, true],
      ['claude', 'http://localhost:8081', true, true],
    ] as const;
    for (const [check, languageToolUrl, needsKey, needsNetwork] of cases) {
      await settings.update((s) => ({ ...s, sites: site, engine: { check, languageToolUrl } }));
      const config = await live();
      expect(config).toMatchObject({ needsKey, needsNetwork });
      expect(JSON.stringify(config)).not.toMatch(
        /localhost|127\.0\.0\.1|example\.org|languagetool/,
      );
    }
  });

  it('developer builds pass the debug overlay switch on; production builds never send it', async () => {
    const { handlers } = withSites({}, { debugOverlay: () => Promise.resolve(true) });
    const config = await handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://news.test/article'),
    );
    expect(config?.debugOverlay).toBe(true);
    const plain = await withSites().handlers['content.config']?.(
      { type: 'content.config' },
      fromPage('https://news.test/article'),
    );
    expect(plain && 'debugOverlay' in plain).toBe(false);
  });

  it('FLD-10: an about:blank or srcdoc frame counts as the site that made it', async () => {
    const { handlers, settings } = withSites();
    await settings.update((s) => ({
      ...s,
      sites: { 'https://mail.test': { live: true, formality: 'neutral' } },
    }));
    const frame = (url: string, origin: string) => ({
      ...fromPage(url),
      sender: { ...fromPage(url).sender, origin },
    });
    for (const url of ['about:blank', 'about:srcdoc']) {
      const config = await handlers['content.config']?.(
        { type: 'content.config' },
        frame(url, 'https://mail.test'),
      );
      expect(config?.siteEnabled, url).toBe(true);
    }
    // A frame's own address wins over the origin it reports.
    const elsewhere = await handlers['content.config']?.(
      { type: 'content.config' },
      frame('https://ads.test/frame', 'https://mail.test'),
    );
    expect(elsewhere?.siteEnabled).toBe(false);
    // An opaque origin (a data: frame) is no site.
    const opaque = await handlers['content.config']?.(
      { type: 'content.config' },
      frame('data:text/html,x', 'null'),
    );
    expect(opaque?.siteEnabled).toBe(false);
  });

  it("Nib's own pages (the practice page) count as enabled", async () => {
    const { handlers } = withSites();
    const config = await handlers['content.config']?.({ type: 'content.config' }, ctx);
    expect(config?.siteEnabled).toBe(true);
  });

  it('options.open opens the options page (NET-01: "Add your API key" links there)', async () => {
    const { handlers, opened } = withSites();
    expect(await handlers['options.open']?.({ type: 'options.open' }, ctx)).toEqual({
      opened: true,
    });
    expect(opened).toEqual(['options']);
  });

  it('options.open can open at a section (task 5.5), and refuses one that does not exist', async () => {
    const { handlers, opened } = withSites();
    await handlers['options.open']?.({ type: 'options.open', section: 'budget' }, ctx);
    expect(opened).toEqual(['options#budget']);
    expect(requestSchema.safeParse({ type: 'options.open', section: 'nowhere' }).success).toBe(
      false,
    );
  });

  it('site.toggle enables and disables through the registry', async () => {
    const { handlers, enable, disable } = withSites();
    const origin = 'https://claude.ai';
    expect(
      await handlers['site.toggle']?.({ type: 'site.toggle', origin, enabled: true }, ctx),
    ).toEqual({
      enabled: true,
    });
    expect(enable).toHaveBeenCalledWith(origin);
    expect(
      await handlers['site.toggle']?.({ type: 'site.toggle', origin, enabled: false }, ctx),
    ).toEqual({
      enabled: false,
    });
    expect(disable).toHaveBeenCalledWith(origin);
  });

  it('site.toggle reports false when Chrome did not grant the site', async () => {
    const { handlers } = withSites({ enable: vi.fn(() => Promise.resolve(false)) });
    expect(
      await handlers['site.toggle']?.(
        { type: 'site.toggle', origin: 'https://x.test', enabled: true },
        ctx,
      ),
    ).toEqual({ enabled: false });
  });

  it('USR-05: pause.set saves a future end time and clears past ones', async () => {
    const { handlers, settings } = withSites();
    expect(
      await handlers['pause.set']?.({ type: 'pause.set', until: NOW + 3_600_000 }, ctx),
    ).toEqual({
      pausedUntil: NOW + 3_600_000,
    });
    expect((await settings.get()).pausedUntil).toBe(NOW + 3_600_000);
    expect(await handlers['pause.set']?.({ type: 'pause.set', until: NOW - 1 }, ctx)).toEqual({
      pausedUntil: null,
    });
    expect(await handlers['pause.set']?.({ type: 'pause.set', until: null }, ctx)).toEqual({
      pausedUntil: null,
    });
  });

  it('without a registry or options opener, the handlers still answer', async () => {
    const mem = memoryStorage();
    const handlers = createHandlers({
      secrets: createSecretStore(mem.area),
      keyStatus: createKeyStatusStore(mem.area),
      settings: createSettingsStore(mem.area, mem.changes),
      engine: {} as Engine,
      log: createLogger(),
      isOnline: () => true,
    });
    expect(
      await handlers['site.toggle']?.(
        { type: 'site.toggle', origin: 'https://x.test', enabled: true },
        ctx,
      ),
    ).toEqual({ enabled: false });
    expect(await handlers['options.open']?.({ type: 'options.open' }, ctx)).toEqual({
      opened: true,
    });
  });
});

describe('card settings (task 3.8)', () => {
  it('USR-03: dictionary.add saves a word once, case-insensitively, and never logs it', async () => {
    const { call, settings, log } = setup();
    expect(await call('dictionary.add', { word: 'Nibbler' })).toEqual({ result: 'added' });
    expect(await call('dictionary.add', { word: 'nibbler' })).toEqual({ result: 'exists' });
    expect((await settings.get()).dictionary).toEqual(['Nibbler']);
    expect(JSON.stringify(log.entries())).not.toMatch(/nibbler/i);
    expect(log.entries().at(-1)?.meta).toEqual({ kind: 'dictionary.exists' });
  });

  it('USR-03: a full dictionary says so and keeps what it has', async () => {
    const { call, settings } = setup();
    const full = Array.from({ length: MAX_DICTIONARY_ENTRIES }, (_, i) => `word${i}`);
    await settings.update((s) => ({ ...s, dictionary: full }));
    expect(await call('dictionary.add', { word: 'another' })).toEqual({ result: 'full' });
    expect((await settings.get()).dictionary).toHaveLength(MAX_DICTIONARY_ENTRIES);
  });

  it('USR-02: category.off turns one type off and leaves the others', async () => {
    const { call, settings } = setup();
    expect(await call('category.off', { category: 'tone' })).toEqual({ off: true });
    const { categories } = await settings.get();
    expect(categories.tone).toBe(false);
    expect(categories.spelling).toBe(true);
  });

  it('only one line of at most 64 characters goes to the dictionary', () => {
    const parse = (word: string) =>
      requestSchema.safeParse({ type: 'dictionary.add', word }).success;
    expect(parse('  teh  ')).toBe(true);
    expect(parse('two words')).toBe(true);
    expect(parse('')).toBe(false);
    expect(parse('   ')).toBe(false);
    expect(parse('a\nb')).toBe(false);
    expect(parse('x'.repeat(65))).toBe(false);
    expect(requestSchema.parse({ type: 'dictionary.add', word: ' teh ' })).toEqual({
      type: 'dictionary.add',
      word: 'teh',
    });
    expect(REQUEST_ACCESS['dictionary.add']).toBe('any');
    expect(REQUEST_ACCESS['category.off']).toBe('any');
  });

  it('PRV-04: dismiss.add takes only a dismiss key, never text', () => {
    const parse = (key: string) => requestSchema.safeParse({ type: 'dismiss.add', key }).success;
    expect(parse(issueKey('I saw', 'teh', 'cat', 'the'))).toBe(true);
    expect(parse('iabc123')).toBe(true);
    expect(parse('teh')).toBe(false);
    expect(parse('i teh cat')).toBe(false);
    expect(parse('i')).toBe(false);
    expect(parse(`i${'a'.repeat(17)}`)).toBe(false);
    expect(parse('IABC')).toBe(false);
    expect(REQUEST_ACCESS['dismiss.add']).toBe('any');
  });
});

describe('settings.export and settings.import (task 4.8, EXT-06)', () => {
  const GMAIL = 'https://mail.google.com';
  const NOTION = 'https://www.notion.so';
  const OLD = 'https://old.example.com';

  function transfer(granted: string[] = [GMAIL]) {
    const mem = memoryStorage();
    const settings = createSettingsStore(mem.area, mem.changes);
    const secrets = createSecretStore(mem.area);
    const keyStatus = createKeyStatusStore(mem.area);
    const states: KeyState[] = [];
    const disable = vi.fn((origin: string) =>
      settings
        .update((s) => {
          const sites = { ...s.sites };
          delete sites[origin];
          return { ...s, sites };
        })
        .then(() => undefined),
    );
    // Like the registry: sites without Chrome's access leave the settings.
    const sync = vi.fn(async () => {
      await settings.update((s) => ({
        ...s,
        sites: Object.fromEntries(Object.entries(s.sites).filter(([o]) => granted.includes(o))),
      }));
      return { registered: [], removed: [] };
    });
    const injectIntoOpenTabs = vi.fn(() => Promise.resolve(0));
    const handlers = createHandlers({
      secrets,
      keyStatus,
      settings,
      engine: {} as Engine,
      log: createLogger(),
      isOnline: () => true,
      sites: { disable, sync, injectIntoOpenTabs } as unknown as SiteRegistry,
      onKeyStateChange: (state) => {
        states.push(state);
        return Promise.resolve();
      },
      now: () => Date.UTC(2026, 11, 8),
    });
    const call = <T extends RequestType>(type: T, extra: Record<string, unknown> = {}) =>
      (handlers[type] as Handler<T>)({ type, ...extra } as never, ctx);
    return { call, settings, secrets, keyStatus, states, disable, sync, injectIntoOpenTabs };
  }

  it('PRV-03: the key is in the export only when you tick it', async () => {
    const { call, secrets, settings } = transfer();
    await secrets.set(GOOD);
    await settings.update((s) => ({ ...s, dictionary: ['Kubernetes'] }));
    const plain = await call('settings.export', { includeKey: false });
    expect(plain.withKey).toBe(false);
    expect(plain.text).not.toContain('GOODKEY');
    expect(plain.text).toContain('Kubernetes');
    const withKey = await call('settings.export', { includeKey: true });
    expect(withKey.withKey).toBe(true);
    expect((JSON.parse(withKey.text) as { apiKey?: string }).apiKey).toBe(GOOD);
  });

  it('EXT-06: an import replaces the settings; sites without access are left out; the key is saved untested', async () => {
    const source = transfer();
    await source.secrets.set(GOOD);
    await source.settings.update((s) => ({
      ...s,
      dialect: 'en-GB',
      dictionary: ['Kubernetes'],
      sites: {
        [GMAIL]: { live: true, formality: 'formal' },
        [NOTION]: { live: false, formality: 'neutral' },
      },
    }));
    const { text } = (await source.call('settings.export', { includeKey: true })) as {
      text: string;
    };

    const target = transfer([GMAIL, OLD]);
    await target.settings.update((s) => ({
      ...s,
      pausedUntil: 123,
      sites: { [OLD]: { live: true, formality: 'neutral' } },
    }));
    expect(await target.call('settings.import', { text })).toEqual({
      result: 'imported',
      sites: 1,
      needAccess: [NOTION],
      key: true,
    });
    const after = await target.settings.get();
    expect(after).toMatchObject({
      dialect: 'en-GB',
      dictionary: ['Kubernetes'],
      onboarded: true,
      pausedUntil: 123,
      sites: { [GMAIL]: { live: true, formality: 'formal' } },
    });
    // A site that isn't in the file is turned off, with its access given back.
    expect(target.disable).toHaveBeenCalledWith(OLD);
    expect(target.injectIntoOpenTabs).toHaveBeenCalledWith([GMAIL]);
    expect(await target.secrets.get()).toBe(GOOD);
    expect(await target.keyStatus.get()).toBe('unknown');
    expect(target.states).toEqual(['unknown']);
  });

  it('an invalid file changes nothing and says why', async () => {
    const { call, settings, secrets, disable } = transfer();
    await settings.update((s) => ({ ...s, dictionary: ['Mine'] }));
    const before = await settings.get();
    const result = (await call('settings.import', { text: '{"format":"nib-settings"' })) as {
      result: string;
      message: string;
    };
    expect(result).toEqual({
      result: 'refused',
      message: "This isn't a Nib settings file. Nothing was changed.",
    });
    expect(await settings.get()).toEqual(before);
    expect(await secrets.get()).toBeNull();
    expect(disable).not.toHaveBeenCalled();
  });
});
