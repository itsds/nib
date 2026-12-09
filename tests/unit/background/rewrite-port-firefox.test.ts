import { describe, expect, it, vi } from 'vitest';
import { type PortLike, createRewritePortHandler } from '../../../src/background/rewrite-port';
import { createSecretStore } from '../../../src/background/secrets';
import type { Engine, RewriteRequest } from '../../../src/engine/engine';
import { NibError } from '../../../src/shared/errors';
import { createLogger } from '../../../src/shared/log';
import { createSettingsStore } from '../../../src/shared/settings';
import { memoryStorage } from '../../helpers/memory-storage';

const RUNTIME_ID = 'nib@itsds';

/** An engine that thinks until aborted, like a long Opus rewrite. */
function thinkingEngine() {
  const requests: RewriteRequest[] = [];
  const engine: Engine = {
    kind: 'mock',
    testKey: () => Promise.reject(new Error('unused')),
    check: () => Promise.reject(new Error('unused')),
    async *rewrite(request) {
      requests.push(request);
      yield { type: 'thinking' };
      await new Promise<void>((_, reject) => {
        request.signal?.addEventListener('abort', () => reject(new NibError('ABORTED')));
      });
    },
  };
  return { engine, requests };
}

describe('a long rewrite in Firefox (task 6a.7)', () => {
  it('FFX-02: every message on the rewrite Port, the keepalive included, counts as activity', async () => {
    const mem = memoryStorage();
    const secrets = createSecretStore(mem.area);
    await secrets.set('sk-ant-api03-test-key');
    const { engine, requests } = thinkingEngine();
    const onActivity = vi.fn();
    const handler = createRewritePortHandler({
      runtimeId: RUNTIME_ID,
      engine,
      secrets,
      settings: createSettingsStore(mem.area, mem.changes),
      isOnline: () => true,
      log: createLogger(),
      onActivity,
    });

    const listeners: ((m: unknown) => void)[] = [];
    const port: PortLike = {
      name: 'rewrite',
      sender: { id: RUNTIME_ID },
      postMessage: () => undefined,
      onMessage: { addListener: (l) => listeners.push(l) },
      onDisconnect: { addListener: () => undefined },
      disconnect: () => undefined,
    };
    handler(port);
    const send = (m: unknown) => listeners.forEach((l) => l(m));

    send({ type: 'start', mode: 'polish', text: 'i has a apple.', site: null });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    expect(onActivity).toHaveBeenCalledTimes(1);
    // The panel pings every 20 s while Claude thinks: each ping keeps the event page awake.
    send({ type: 'keepalive' });
    send({ type: 'keepalive' });
    expect(onActivity).toHaveBeenCalledTimes(3);
    send({ type: 'cancel' });
    expect(onActivity).toHaveBeenCalledTimes(4);
  });
});
