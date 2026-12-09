import { describe, expect, it, vi } from 'vitest';
import { NibError } from '../../../src/shared/errors';
import {
  REQUEST_ACCESS,
  apiKeySchema,
  pushSchema,
  requestSchema,
  responseSchemas,
  rewriteClientMessageSchema,
  rewriteServerMessageSchema,
  sendRequest,
} from '../../../src/shared/messages';

const check = {
  type: 'check.request',
  reqId: 'r1',
  fieldKey: 'f1',
  site: 'https://mail.google.com',
  formality: 'neutral',
  paragraphs: [{ id: 'p1', text: 'Their going home.' }],
};

describe('request validation', () => {
  it('accepts every Phase 0 request shape', () => {
    for (const message of [
      { type: 'key.status' },
      { type: 'key.set', apiKey: 'sk-ant-api03-abcdefgh' },
      { type: 'key.clear' },
      { type: 'key.test' },
      { type: 'key.test', apiKey: 'sk-ant-api03-abcdefgh' },
      check,
      { type: 'budget.status' },
      { type: 'site.toggle', origin: 'https://claude.ai', enabled: true },
      { type: 'pause.set', until: null },
      {
        type: 'diag.event',
        event: 'diag',
        meta: { kind: 'apply.insert-text', ok: true, chars: 12 },
      },
      { type: 'diag.event', event: 'diag', meta: { kind: 'fix-all', count: 3, ok: true } },
    ]) {
      expect(requestSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
    }
  });

  it('PRV-06: rejects malformed or unknown messages', () => {
    for (const message of [
      null,
      'key.status',
      {},
      { type: 'key.steal' },
      { type: 'key.set' },
      { type: 'key.set', apiKey: 'has spaces in the key' },
      { ...check, site: 'javascript:alert(1)' },
      { ...check, paragraphs: [] },
      { ...check, paragraphs: Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, text: 'x' })) },
      { type: 'site.toggle', origin: 'https://claude.ai/path', enabled: true },
      { type: 'diag.event', event: 'free text here' },
    ]) {
      expect(requestSchema.safeParse(message).success, JSON.stringify(message)).toBe(false);
    }
  });

  it('PRV-10: a content script reports only its own diagnostics: kinds from a list, counts, no text', () => {
    const diag = (meta: unknown, event = 'diag') => ({ type: 'diag.event', event, meta });
    for (const message of [
      // Another event name: a script in the content world can't log "key saved" or a fake error.
      diag({ kind: 'apply.setter' }, 'key.saved'),
      diag({ kind: 'apply.setter' }, 'engine.error'),
      // A kind that isn't one of the content scripts' own, even a well-formed one.
      diag({ kind: 'hello' }),
      diag({ kind: 'settings.export' }),
      // Any other field, text above all.
      diag({ kind: 'apply.paste', text: 'Dear Sam, see you at 5' }),
      diag({ kind: 'apply.paste', origin: 'https://claude.ai' }),
      diag({ kind: 'apply.paste', chars: '12' }),
      diag({ kind: 'apply.paste', count: -1 }),
      diag({ kind: 'apply.paste', count: 1.5 }),
      diag(undefined),
      { type: 'diag.event', event: 'diag' },
    ]) {
      expect(requestSchema.safeParse(message).success, JSON.stringify(message)).toBe(false);
    }
  });

  it('marks key and site changes as extension-page only', () => {
    expect(REQUEST_ACCESS['key.set']).toBe('extension-page');
    expect(REQUEST_ACCESS['key.test']).toBe('extension-page');
    expect(REQUEST_ACCESS['key.clear']).toBe('extension-page');
    expect(REQUEST_ACCESS['site.toggle']).toBe('extension-page');
    expect(REQUEST_ACCESS['pause.set']).toBe('extension-page');
    expect(REQUEST_ACCESS['key.status']).toBe('any');
    expect(REQUEST_ACCESS['check.request']).toBe('any');
  });

  it('LTE-20: Test connection comes only from Nib’s pages, with an address the settings would accept', () => {
    expect(REQUEST_ACCESS['server.test']).toBe('extension-page');
    const test = (url: string) => requestSchema.safeParse({ type: 'server.test', url }).success;
    expect(test('http://localhost:8081')).toBe(true);
    expect(test('https://lt.example.org')).toBe(true);
    // LTE-09: plain http only to this computer; nothing that isn't an address.
    expect(test('http://lt.example.org')).toBe(false);
    expect(test('javascript:alert(1)')).toBe(false);
  });

  it('checks the API key format only loosely', () => {
    expect(apiKeySchema.safeParse('  sk-ant-api03-abcdefgh  ').data).toBe('sk-ant-api03-abcdefgh');
    expect(apiKeySchema.safeParse('short').success).toBe(false);
    expect(apiKeySchema.safeParse('x'.repeat(600)).success).toBe(false);
  });

  it('PRV-03: a key.status answer can never carry the key', () => {
    expect(responseSchemas['key.status'].safeParse({ state: 'valid' }).success).toBe(true);
    expect(
      responseSchemas['key.status'].safeParse({ state: 'valid', apiKey: 'sk-ant-x' }).success,
    ).toBe(false);
  });

  it('a check answers in its reply, with issues per unit; there is no check push (Phase 3)', () => {
    const issue = {
      start: 0,
      end: 5,
      original: 'Their',
      replacements: ["They're"],
      category: 'grammar',
      explanation: 'Use "they are" here.',
      confidence: 'high',
      contextBefore: '',
      contextAfter: ' going home.',
      key: 'iabc',
    };
    const reply = responseSchemas['check.request'];
    expect(reply.safeParse({ results: [{ id: 'p1', issues: [issue] }] }).success).toBe(true);
    expect(reply.safeParse({ results: [], paused: true }).success).toBe(true);
    // A drawable issue always has a fix and a key.
    expect(
      reply.safeParse({ results: [{ id: 'p1', issues: [{ ...issue, replacements: [] }] }] })
        .success,
    ).toBe(false);
    expect(reply.safeParse({ accepted: true }).success).toBe(false);
    expect(pushSchema.safeParse({ type: 'check.result', reqId: 'r', issues: [] }).success).toBe(
      false,
    );
    expect(pushSchema.safeParse({ type: 'check.error', reqId: 'r', code: 'OFFLINE' }).success).toBe(
      false,
    );
  });

  it('TIM-09, FLD-13: check.cancel names a field and may come from a content script', () => {
    expect(requestSchema.safeParse({ type: 'check.cancel', fieldKey: 'f1' }).success).toBe(true);
    expect(requestSchema.safeParse({ type: 'check.cancel', fieldKey: '' }).success).toBe(false);
    expect(REQUEST_ACCESS['check.cancel']).toBe('any');
    expect(responseSchemas['check.cancel'].safeParse({ cancelled: 2 }).success).toBe(true);
  });

  it('defines the push and rewrite port messages from PLAN 3.5', () => {
    expect(
      rewriteClientMessageSchema.safeParse({
        type: 'start',
        mode: 'polish',
        text: 'Hi',
        site: null,
      }).success,
    ).toBe(true);
    expect(rewriteClientMessageSchema.safeParse({ type: 'cancel' }).success).toBe(true);
    for (const m of [
      { type: 'thinking' },
      { type: 'delta', text: 'a' },
      {
        type: 'done',
        fullText: 'a',
        usage: { inTokens: 0, outTokens: 0, model: 'm' },
        stopReason: null,
      },
      { type: 'error', code: 'REFUSED' },
    ]) {
      expect(rewriteServerMessageSchema.safeParse(m).success).toBe(true);
    }
  });
});

describe('sendRequest', () => {
  it('returns validated data', async () => {
    const res = await sendRequest({ type: 'key.status' }, () =>
      Promise.resolve({ ok: true, data: { state: 'missing' } }),
    );
    expect(res).toEqual({ state: 'missing' });
  });

  it("throws the background's error code", async () => {
    await expect(
      sendRequest({ type: 'key.test' }, () => Promise.resolve({ ok: false, code: 'OFFLINE' })),
    ).rejects.toEqual(new NibError('OFFLINE'));
  });

  it('throws BAD_RESPONSE for a malformed answer', async () => {
    await expect(
      sendRequest({ type: 'key.status' }, () => Promise.resolve(undefined)),
    ).rejects.toMatchObject({
      code: 'BAD_RESPONSE',
    });
    await expect(
      sendRequest({ type: 'key.status' }, () =>
        Promise.resolve({ ok: true, data: { state: 'x' } }),
      ),
    ).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('throws UNKNOWN when the background cannot be reached', async () => {
    await expect(
      sendRequest({ type: 'key.status' }, () => Promise.reject(new Error('port closed'))),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });
  });

  it('uses chrome.runtime.sendMessage by default', async () => {
    const { fakeBrowser } = await import('wxt/testing/fake-browser');
    const send = vi
      .spyOn(fakeBrowser.runtime, 'sendMessage')
      // The fake's sendMessage is typed as returning void.
      .mockResolvedValue({ ok: true, data: { state: 'valid' } } as never);
    await expect(sendRequest({ type: 'key.status' })).resolves.toEqual({ state: 'valid' });
    expect(send).toHaveBeenCalledWith({ type: 'key.status' });
  });
});
