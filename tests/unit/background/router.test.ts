import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { createRouter, type Handlers, levelOf, type Sender } from '../../../src/background/router';
import { NibError } from '../../../src/shared/errors';
import { createLogger } from '../../../src/shared/log';

const ID = 'nibextensionid';
const ORIGIN = `chrome-extension://${ID}/`;
const optionsPage: Sender = { id: ID, url: `${ORIGIN}options.html` };
const contentScript: Sender = { id: ID, url: 'https://mail.google.com/mail/u/0/', tab: { id: 3 } };

function setup(handlers: Handlers = {}) {
  const log = createLogger();
  const all: Handlers = {
    'key.status': vi.fn(() => Promise.resolve({ state: 'missing' as const })),
    'key.set': vi.fn(() => Promise.resolve({ saved: true as const })),
    ...handlers,
  };
  return {
    router: createRouter({ runtimeId: ID, extensionOrigin: ORIGIN, handlers: all, log }),
    log,
    all,
  };
}

describe('router', () => {
  it('PRV-06: messages from another extension are ignored without a reply', async () => {
    const { router, all, log } = setup();
    const sendResponse = vi.fn();
    const other: Sender = {
      id: 'someotherextension',
      url: 'chrome-extension://someotherextension/x.html',
    };
    expect(router.listener({ type: 'key.status' }, other, sendResponse)).toBe(false);
    expect(
      await router.handle({ type: 'key.set', apiKey: 'sk-ant-api03-abcdefgh' }, other),
    ).toBeUndefined();
    expect(sendResponse).not.toHaveBeenCalled();
    expect(all['key.status']).not.toHaveBeenCalled();
    expect(all['key.set']).not.toHaveBeenCalled();
    expect(log.entries().map((e) => e.meta.reason)).toEqual(['sender', 'sender']);
  });

  it('PRV-06: messages without a sender ID are ignored', async () => {
    const { router } = setup();
    expect(
      await router.handle({ type: 'key.status' }, { url: 'https://evil.example/' }),
    ).toBeUndefined();
    expect(await router.handle({ type: 'key.status' }, {})).toBeUndefined();
  });

  it('PRV-06: an empty runtime ID never matches', async () => {
    const log = createLogger();
    const router = createRouter({ runtimeId: '', extensionOrigin: ORIGIN, handlers: {}, log });
    expect(await router.handle({ type: 'key.status' }, { id: '' })).toBeUndefined();
  });

  it('PRV-06: malformed messages get BAD_REQUEST and run no handler', async () => {
    const { router, all, log } = setup();
    for (const message of [
      null,
      'key.status',
      { type: 'key.steal' },
      { type: 'key.set', apiKey: 1 },
    ]) {
      expect(await router.handle(message, optionsPage)).toEqual({ ok: false, code: 'BAD_REQUEST' });
    }
    expect(all['key.set']).not.toHaveBeenCalled();
    expect(log.entries().every((e) => e.meta.reason === 'schema')).toBe(true);
  });

  it('PRV-06: key changes from a content script are ignored', async () => {
    const { router, all } = setup();
    const sendResponse = vi.fn();
    const msg = { type: 'key.set', apiKey: 'sk-ant-api03-abcdefgh' };
    expect(router.listener(msg, contentScript, sendResponse)).toBe(false);
    expect(await router.handle({ type: 'key.test' }, contentScript)).toBeUndefined();
    expect(sendResponse).not.toHaveBeenCalled();
    expect(all['key.set']).not.toHaveBeenCalled();
  });

  it('PRV-06: a page URL that only looks like the extension is not trusted', async () => {
    const { router } = setup();
    const fake: Sender = { id: ID, url: `https://evil.example/?${ORIGIN}`, tab: {} };
    expect(await router.handle({ type: 'key.clear' }, fake)).toBeUndefined();
  });

  it('handles key changes from Nib pages', async () => {
    const { router, all } = setup();
    const res = await router.handle(
      { type: 'key.set', apiKey: 'sk-ant-api03-abcdefgh' },
      optionsPage,
    );
    expect(res).toEqual({ ok: true, data: { saved: true } });
    expect(all['key.set']).toHaveBeenCalledWith(
      { type: 'key.set', apiKey: 'sk-ant-api03-abcdefgh' },
      { sender: optionsPage, fromExtensionPage: true },
    );
  });

  it('handles messages any Nib context may send, from content scripts too', async () => {
    const { router } = setup();
    expect(await router.handle({ type: 'key.status' }, contentScript)).toEqual({
      ok: true,
      data: { state: 'missing' },
    });
  });

  it('replies asynchronously through sendResponse', async () => {
    const { router } = setup();
    const sendResponse = vi.fn();
    expect(router.listener({ type: 'key.status' }, optionsPage, sendResponse)).toBe(true);
    await vi.waitFor(() =>
      expect(sendResponse).toHaveBeenCalledWith({ ok: true, data: { state: 'missing' } }),
    );
  });

  it('replies at once to malformed messages', () => {
    const { router } = setup();
    const sendResponse = vi.fn();
    expect(router.listener({ type: 42 }, optionsPage, sendResponse)).toBe(false);
    expect(sendResponse).toHaveBeenCalledWith({ ok: false, code: 'BAD_REQUEST' });
  });

  it('answers UNKNOWN for a valid message with no handler yet', async () => {
    const { router } = setup();
    expect(await router.handle({ type: 'budget.status' }, contentScript)).toEqual({
      ok: false,
      code: 'UNKNOWN',
    });
  });

  it('logs a cancelled check quietly, expected states as warnings, the rest as errors', async () => {
    expect(levelOf('ABORTED')).toBe('debug');
    expect(levelOf('OFFLINE')).toBe('warn');
    expect(levelOf('BUDGET_EXCEEDED')).toBe('warn');
    expect(levelOf('BAD_RESPONSE')).toBe('error');
    // LTE-02, LTE-07: a LanguageTool server that isn't running, or no access to it, is a state you see.
    expect(levelOf('LT_UNREACHABLE')).toBe('warn');
    expect(levelOf('LT_NO_ACCESS')).toBe('warn');
    expect(levelOf('LT_BAD_RESPONSE')).toBe('error');
    const { router, log } = setup({
      'key.status': () => Promise.reject(new NibError('ABORTED')),
    });
    await router.handle({ type: 'key.status' }, optionsPage);
    expect(log.entries().map((e) => [e.level, e.meta.code])).toEqual([['debug', 'ABORTED']]);
  });

  it('turns handler errors into codes', async () => {
    const { router } = setup({
      'key.status': () => Promise.reject(new NibError('OFFLINE')),
      'key.clear': () => Promise.reject(new Error('boom: some internal detail')),
    });
    expect(await router.handle({ type: 'key.status' }, optionsPage)).toEqual({
      ok: false,
      code: 'OFFLINE',
    });
    expect(await router.handle({ type: 'key.clear' }, optionsPage)).toEqual({
      ok: false,
      code: 'UNKNOWN',
    });
  });

  it('PRV-06: Nib never listens for messages from web pages or other extensions', async () => {
    const background = await readFile('src/entrypoints/background.ts', 'utf8');
    const config = await readFile('wxt.config.ts', 'utf8');
    expect(background).not.toMatch(
      /onMessageExternal|onConnectExternal|addEventListener\(\s*['"]message/,
    );
    expect(config).not.toContain('externally_connectable');
  });
});
