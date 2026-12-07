import { describe, expect, it, vi } from 'vitest';
import {
  type PortLike,
  type RewriteBudget,
  createRewritePortHandler,
} from '../../../src/background/rewrite-port';
import { createSecretStore } from '../../../src/background/secrets';
import type { Engine, RewriteEvent, RewriteRequest } from '../../../src/engine/engine';
import { MockEngine, staticScenario } from '../../../src/engine/mock';
import { MAX_REWRITE_CHARS } from '../../../src/shared/constants';
import { NibError } from '../../../src/shared/errors';
import { createLogger } from '../../../src/shared/log';
import type { RewriteServerMessage } from '../../../src/shared/messages';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const RUNTIME_ID = 'nib-extension-id';
const KEY = 'sk-ant-api03-test-key';
const TEXT = 'i has a apple. Their going to the park.';

function fakePort(senderId: string | undefined = RUNTIME_ID, name = 'rewrite') {
  const sent: RewriteServerMessage[] = [];
  const messageListeners: ((m: unknown) => void)[] = [];
  const disconnectListeners: (() => void)[] = [];
  let disconnected = false;
  const port: PortLike = {
    name,
    sender: { id: senderId },
    postMessage: (m) => {
      if (disconnected) throw new Error('Attempting to use a disconnected port object');
      sent.push(m);
    },
    onMessage: { addListener: (l) => messageListeners.push(l) },
    onDisconnect: { addListener: (l) => disconnectListeners.push(l) },
    disconnect: () => {
      disconnected = true;
    },
  };
  return {
    port,
    sent,
    send: (m: unknown) => messageListeners.forEach((l) => l(m)),
    /** The other end went away (panel closed, tab closed). */
    close: () => {
      disconnected = true;
      disconnectListeners.forEach((l) => l());
    },
    isDisconnected: () => disconnected,
  };
}

async function setup(
  options: {
    key?: string | null;
    engine?: Engine;
    online?: boolean;
    budget?: RewriteBudget;
  } = {},
) {
  const mem = memoryStorage();
  const settings = createSettingsStore(mem.area, mem.changes);
  const secrets = createSecretStore(mem.area);
  if (options.key !== null) await secrets.set(options.key ?? KEY);
  const log = createLogger();
  const engine =
    options.engine ??
    new MockEngine(staticScenario({ rewrite: { chunks: ['I have ', 'an apple.'] } }));
  const handler = createRewritePortHandler({
    runtimeId: RUNTIME_ID,
    engine,
    secrets,
    settings,
    isOnline: () => options.online ?? true,
    log,
    ...(options.budget ? { budget: options.budget } : {}),
  });
  return { handler, settings, log, engine };
}

const start = (extra: Record<string, unknown> = {}) => ({
  type: 'start',
  mode: 'polish',
  text: TEXT,
  site: 'https://mail.google.com',
  ...extra,
});

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

/** An engine that records its requests and streams until aborted. */
function spyEngine(events: RewriteEvent[] = [], hang = false) {
  const requests: RewriteRequest[] = [];
  const engine: Engine = {
    kind: 'mock',
    testKey: () => Promise.reject(new Error('unused')),
    check: () => Promise.reject(new Error('unused')),
    async *rewrite(request) {
      requests.push(request);
      for (const event of events) yield event;
      if (hang) {
        await new Promise<void>((_, reject) => {
          request.signal?.addEventListener('abort', () => reject(new NibError('ABORTED')));
        });
      }
    },
  };
  return { engine, requests };
}

describe('rewrite Port (background)', () => {
  it('RWR-02: streams thinking, deltas and done to the panel', async () => {
    const { handler } = await setup();
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await settle();
    expect(p.sent).toEqual([
      { type: 'thinking' },
      { type: 'delta', text: 'I have ' },
      { type: 'delta', text: 'an apple.' },
      {
        type: 'done',
        fullText: 'I have an apple.',
        usage: { inTokens: 0, outTokens: 0, model: 'claude-opus-5-5' },
        stopReason: 'end_turn',
      },
    ]);
  });

  it('uses the rewrite model, effort, dialect and style profile from settings', async () => {
    const { engine, requests } = spyEngine();
    const { handler, settings } = await setup({ engine });
    await settings.update((s) => ({
      ...s,
      models: { ...s.models, rewrite: 'claude-sonnet-5-5' },
      effort: { ...s.effort, rewrite: 'high' },
      dialect: 'en-GB',
      styleProfile: 'Warm.',
    }));
    const p = fakePort();
    handler(p.port);
    p.send(start({ mode: 'custom', instruction: 'Make it rhyme.' }));
    await settle();
    expect(requests[0]).toMatchObject({
      apiKey: KEY,
      model: 'claude-sonnet-5-5',
      effort: 'high',
      mode: 'custom',
      instruction: 'Make it rhyme.',
      text: TEXT,
      dialect: 'en-GB',
      styleProfile: 'Warm.',
    });
  });

  it('PRV-06: a Port from anyone else is closed at once', async () => {
    const { engine, requests } = spyEngine();
    const { handler, log } = await setup({ engine });
    const p = fakePort('another-extension');
    handler(p.port);
    expect(p.isDisconnected()).toBe(true);
    p.send(start());
    await settle();
    expect(requests).toEqual([]);
    expect(log.entries().at(-1)).toMatchObject({ event: 'message.rejected' });
  });

  it('ignores Ports with other names', async () => {
    const { engine, requests } = spyEngine();
    const { handler } = await setup({ engine });
    const p = fakePort(RUNTIME_ID, 'something-else');
    handler(p.port);
    p.send(start());
    await settle();
    expect(requests).toEqual([]);
    expect(p.isDisconnected()).toBe(false);
  });

  it('NET-01: no key yet says NO_KEY and sends nothing', async () => {
    const { engine, requests } = spyEngine();
    const { handler } = await setup({ key: null, engine });
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await settle();
    expect(p.sent).toEqual([{ type: 'error', code: 'NO_KEY' }]);
    expect(requests).toEqual([]);
  });

  it('RWR-10: more than 20,000 characters is TOO_LARGE, never truncated', async () => {
    const { engine, requests } = spyEngine();
    const { handler } = await setup({ engine });
    const p = fakePort();
    handler(p.port);
    p.send(start({ text: 'a'.repeat(MAX_REWRITE_CHARS + 1) }));
    await settle();
    expect(p.sent).toEqual([{ type: 'error', code: 'TOO_LARGE' }]);
    expect(requests).toEqual([]);
  });

  it('NET-05: offline says OFFLINE and sends nothing', async () => {
    const { engine, requests } = spyEngine();
    const { handler } = await setup({ engine, online: false });
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await settle();
    expect(p.sent).toEqual([{ type: 'error', code: 'OFFLINE' }]);
    expect(requests).toEqual([]);
  });

  it('RWR-03: Cancel aborts the request, and no error is shown for it', async () => {
    const { engine, requests } = spyEngine([{ type: 'thinking' }], true);
    const { handler } = await setup({ engine });
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await settle();
    p.send({ type: 'cancel' });
    await settle();
    expect(requests[0]?.signal?.aborted).toBe(true);
    expect(p.sent).toEqual([{ type: 'thinking' }]);
  });

  it('RWR-03: closing the panel (the Port) aborts the request', async () => {
    const engine = new MockEngine(
      staticScenario({ delayMs: 20, rewrite: { chunks: ['a', 'b', 'c', 'd'] } }),
    );
    const spy = vi.spyOn(engine, 'rewrite');
    const { handler } = await setup({ engine });
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await new Promise((r) => setTimeout(r, 30));
    p.close();
    await new Promise((r) => setTimeout(r, 60));
    const request = spy.mock.calls[0]?.[0];
    expect(request?.signal?.aborted).toBe(true);
    expect(p.sent.some((m) => m.type === 'done')).toBe(false);
  });

  it('RWR-12: a refusal reaches the panel as REFUSED', async () => {
    const engine = new MockEngine(staticScenario({ rewrite: { chunks: [], error: 'REFUSED' } }));
    const { handler } = await setup({ engine });
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await settle();
    expect(p.sent.at(-1)).toEqual({ type: 'error', code: 'REFUSED' });
  });

  it('an unexpected engine failure is UNKNOWN', async () => {
    const engine: Engine = {
      ...spyEngine().engine,
      rewrite: () => ({
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error('boom')) }),
      }),
    };
    const { handler } = await setup({ engine });
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await settle();
    expect(p.sent).toEqual([{ type: 'error', code: 'UNKNOWN' }]);
  });

  it('a malformed message gets BAD_REQUEST; keepalive and a second start while running are ignored', async () => {
    const { engine, requests } = spyEngine([{ type: 'thinking' }], true);
    const { handler } = await setup({ engine });
    const p = fakePort();
    handler(p.port);
    p.send({ type: 'start', mode: 'shout', text: 'x', site: null });
    expect(p.sent).toEqual([{ type: 'error', code: 'BAD_REQUEST' }]);
    p.send(start());
    p.send({ type: 'keepalive' });
    p.send(start());
    await settle();
    expect(requests).toHaveLength(1);
    p.close();
  });

  it('NET-07: over the daily cap is BUDGET_EXCEEDED; confirming goes ahead; usage is recorded per attempt', async () => {
    const allowed: boolean[] = [];
    const recorded: unknown[] = [];
    const budget: RewriteBudget = {
      allow: ({ confirmed }) => {
        allowed.push(confirmed);
        return Promise.resolve(confirmed ? { ok: true } : { ok: false, canOverride: true });
      },
      record: (usage) => {
        recorded.push(usage);
        return Promise.resolve();
      },
    };
    const { handler } = await setup({ budget });
    const first = fakePort();
    handler(first.port);
    first.send(start());
    await settle();
    expect(first.sent).toEqual([{ type: 'error', code: 'BUDGET_EXCEEDED', canOverride: true }]);

    const second = fakePort();
    handler(second.port);
    second.send(start({ confirmOverBudget: true }));
    await settle();
    expect(allowed).toEqual([false, true]);
    expect(second.sent.at(-1)).toMatchObject({ type: 'done' });
    expect(recorded).toEqual([[{ inTokens: 0, outTokens: 0, model: 'claude-opus-5-5' }]]);
  });

  it('PRV-04: the log holds lengths, codes and token counts, never the text', async () => {
    const { handler, log } = await setup();
    const p = fakePort();
    handler(p.port);
    p.send(start());
    await settle();
    const dump = JSON.stringify(log.entries());
    expect(dump).not.toContain('apple');
    expect(dump).not.toContain(KEY);
    expect(log.entries().at(-1)).toMatchObject({
      event: 'engine.request',
      meta: { kind: 'rewrite.done', ok: true, chars: 'I have an apple.'.length },
    });
  });

  it('a Port that closed before the answer gets no message and nothing throws', async () => {
    const { handler } = await setup();
    const p = fakePort();
    handler(p.port);
    p.send(start());
    p.close();
    await settle();
    expect(p.sent).toEqual([]);
  });
});
