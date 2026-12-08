import { describe, expect, it, vi } from 'vitest';
import { LOG_BUFFER_SIZE } from '../../../src/shared/constants';
import {
  createLogger,
  log,
  parseLogEntry,
  sanitizeMeta,
  type LogMeta,
} from '../../../src/shared/log';

const KEY = 'sk-ant-api03-SECRETSECRETSECRET_abc-123';

describe('logger', () => {
  it('keeps the most recent entries in order (ring buffer)', () => {
    let t = 0;
    const logger = createLogger({ capacity: 3, now: () => ++t });
    for (let i = 0; i < 5; i += 1) logger.info('diag', { count: i });
    expect(logger.entries().map((e) => e.meta.count)).toEqual([2, 3, 4]);
    expect(logger.entries().map((e) => e.t)).toEqual([3, 4, 5]);
    logger.clear();
    expect(logger.entries()).toEqual([]);
    logger.warn('startup');
    expect(logger.entries()).toHaveLength(1);
  });

  it(`holds ${LOG_BUFFER_SIZE} entries by default`, () => {
    const logger = createLogger();
    for (let i = 0; i < LOG_BUFFER_SIZE + 10; i += 1) logger.debug('diag', { count: i });
    expect(logger.entries()).toHaveLength(LOG_BUFFER_SIZE);
    expect(logger.entries()[0]?.meta.count).toBe(10);
  });

  it('drops entries below the minimum level and unknown events', () => {
    const logger = createLogger({ minLevel: 'warn' });
    logger.debug('startup');
    logger.info('startup');
    logger.warn('startup');
    logger.error('startup');
    // @ts-expect-error -- events come from a fixed list
    logger.error('user typed: hello');
    expect(logger.entries().map((e) => e.level)).toEqual(['warn', 'error']);
  });

  it('entries are frozen', () => {
    const logger = createLogger();
    logger.info('startup', { ms: 1 });
    const [entry] = logger.entries();
    expect(Object.isFrozen(entry)).toBe(true);
    expect(Object.isFrozen(entry?.meta)).toBe(true);
  });

  it('echoes to the console only when asked, still metadata only', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    createLogger().info('startup');
    expect(debug).not.toHaveBeenCalled();
    const logger = createLogger({ echo: true });
    logger.debug('startup', { ms: 2 });
    logger.error('engine.error', { code: 'TIMEOUT' });
    expect(debug).toHaveBeenCalledWith('[nib] startup', { ms: 2 });
    expect(error).toHaveBeenCalledWith('[nib] engine.error', { code: 'TIMEOUT' });
  });

  it('exports a shared logger for the current context', () => {
    expect(typeof log.info).toBe('function');
  });
});

describe('sanitizeMeta', () => {
  it('PRV-04: keeps only allowed metadata fields', () => {
    const meta = {
      origin: 'https://mail.google.com',
      model: 'claude-haiku-5-5',
      code: 'TIMEOUT',
      reason: 'schema',
      kind: 'key.test',
      ok: false,
      status: 401,
      ms: 12.5,
      inTokens: 10,
      outTokens: 2,
      count: 3,
      chars: 120,
    };
    expect(sanitizeMeta(meta)).toEqual(meta);
  });

  it('PRV-04: text and unknown fields are dropped, even through a cast', () => {
    const meta = {
      text: 'Dear Sam, my password is hunter2',
      paragraph: 'secret',
      origin: 'https://mail.google.com/mail/u/0/#inbox?compose=new',
      model: 'a model with spaces',
      code: 'NOT_A_CODE',
      reason: 'because',
      kind: 'Some Free Text',
      ok: 'yes',
      ms: Number.NaN,
      count: '3',
    } as unknown as LogMeta;
    expect(sanitizeMeta(meta)).toEqual({});
    expect(sanitizeMeta(null)).toEqual({});
    expect(sanitizeMeta('text')).toEqual({});
  });

  it('PRV-03: an API key never reaches the log, whatever field it is put in', () => {
    const logger = createLogger();
    const attempts = ['origin', 'model', 'code', 'reason', 'kind', 'text', 'apiKey'].map(
      (field): LogMeta => ({ [field]: KEY }),
    );
    for (const meta of attempts) logger.info('key.tested', meta);
    logger.info('key.tested', { model: 'sk-ant-short' });
    logger.info('key.tested', { kind: 'sk-ant-key' });
    expect(JSON.stringify(logger.entries())).not.toContain('sk-ant');
  });
});

describe('restore and subscribe (task 4.7)', () => {
  it('puts saved entries back before the new ones, within the capacity', () => {
    let t = 100;
    const logger = createLogger({ capacity: 4, now: () => ++t });
    logger.info('startup');
    logger.restore([
      { t: 1, level: 'info', event: 'diag', meta: { count: 1 } },
      { t: 2, level: 'warn', event: 'engine.error', meta: { code: 'TIMEOUT' } },
      { t: 3, level: 'info', event: 'diag', meta: { count: 3 } },
    ]);
    expect(logger.entries().map((e) => e.t)).toEqual([1, 2, 3, 101]);
    logger.info('diag', { count: 9 });
    // Full: the oldest goes first.
    expect(logger.entries().map((e) => e.t)).toEqual([2, 3, 101, 102]);
  });

  it('PRV-04: restored entries are checked again; text and keys are dropped', () => {
    const logger = createLogger();
    logger.restore([
      { t: 1, level: 'info', event: 'diag', meta: { kind: 'ok', text: 'Dear Sam, I quit.' } },
      { t: 2, level: 'info', event: 'diag', meta: { kind: KEY, model: KEY, count: 2 } },
      { t: 3, level: 'loud', event: 'diag', meta: {} },
      { t: 4, level: 'info', event: 'typed: hello', meta: {} },
      { t: 'now', level: 'info', event: 'diag', meta: {} },
      'Dear Sam',
      null,
    ]);
    expect(logger.entries()).toEqual([
      { t: 1, level: 'info', event: 'diag', meta: { kind: 'ok' } },
      { t: 2, level: 'info', event: 'diag', meta: { count: 2 } },
    ]);
    expect(JSON.stringify(logger.entries())).not.toMatch(/Dear Sam|sk-ant/);
    logger.restore('not a list');
    logger.restore([]);
    expect(logger.entries()).toHaveLength(2);
    expect(parseLogEntry({ t: 1, level: 'info', event: 'diag' })).toEqual({
      t: 1,
      level: 'info',
      event: 'diag',
      meta: {},
    });
  });

  it('tells subscribers of every write, restore and clear', () => {
    const logger = createLogger();
    const listener = vi.fn();
    const stop = logger.subscribe(listener);
    logger.info('startup');
    logger.restore([{ t: 1, level: 'info', event: 'diag', meta: {} }]);
    logger.clear();
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    logger.info('startup');
    expect(listener).toHaveBeenCalledTimes(3);
  });
});
