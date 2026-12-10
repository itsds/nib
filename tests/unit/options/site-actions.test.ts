import { describe, expect, it, vi } from 'vitest';
import {
  askAccess,
  changePresets,
  enableOrigins,
} from '../../../src/entrypoints/options/site-actions';
import {
  chooseEngine,
  requestServerAccess,
  testServer,
} from '../../../src/entrypoints/options/engine-actions';
import { defaultSettings } from '../../../src/shared/settings';

/** Records the order things happen in: the prompt, then each message. */
function recorder(granted = true) {
  const order: string[] = [];
  const permissions = {
    request: vi.fn(({ origins }: { origins: string[] }) => {
      order.push(`request ${origins.join(' ')}`);
      return Promise.resolve(granted);
    }),
    remove: vi.fn(() => Promise.resolve(true)),
  };
  const send = vi.fn((message: unknown) => {
    const m = message as { type: string; origin?: string; enabled?: boolean };
    order.push(
      `${m.type} ${m.origin ?? ''} ${m.enabled === undefined ? '' : String(m.enabled)}`.trim(),
    );
    if (m.type === 'site.toggle')
      return Promise.resolve({ ok: true, data: { enabled: !!m.enabled } });
    return Promise.resolve({ ok: true, data: { ok: true, matches: 1 } });
  });
  return { order, permissions, send };
}

describe('asking for access in Firefox (task 6a.4)', () => {
  it('FFX-03: saving presets asks for the new sites before turning the unticked ones off', async () => {
    const { order, permissions, send } = recorder();
    const pending = changePresets(['https://www.linkedin.com'], ['https://mail.google.com'], {
      permissions,
      send,
    });
    // Asked in the click itself, first, before anything was awaited.
    expect(order[0]).toBe('request https://www.linkedin.com/*');
    expect(permissions.request).toHaveBeenCalledOnce();
    expect(await pending).toEqual({ enabled: ['https://www.linkedin.com'], refused: [] });
    expect(order).toEqual([
      'request https://www.linkedin.com/*',
      'site.toggle https://mail.google.com false',
      'site.toggle https://www.linkedin.com true',
    ]);
  });

  it('FFX-03: a refused prompt still turns the unticked presets off, and the new ones stay off', async () => {
    const { order, permissions, send } = recorder(false);
    const outcome = await changePresets(['https://www.linkedin.com'], ['https://mail.google.com'], {
      permissions,
      send,
    });
    expect(outcome).toEqual({ enabled: [], refused: ['https://www.linkedin.com'] });
    expect(order).toEqual([
      'request https://www.linkedin.com/*',
      'site.toggle https://mail.google.com false',
    ]);
  });

  it('FFX-03: only unticking asks nothing', async () => {
    const { order, permissions, send } = recorder();
    await changePresets([], ['https://mail.google.com'], { permissions, send });
    expect(permissions.request).not.toHaveBeenCalled();
    expect(order).toEqual(['site.toggle https://mail.google.com false']);
    await expect(askAccess([], permissions)).resolves.toBe(true);
  });

  it('FFX-03: adding a site asks before its first await, in one prompt', () => {
    const { permissions, send } = recorder();
    void enableOrigins(['https://a.example', 'https://b.example'], { permissions, send });
    expect(permissions.request).toHaveBeenCalledOnce();
    expect(permissions.request).toHaveBeenCalledWith({
      origins: ['https://a.example/*', 'https://b.example/*'],
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('FFX-03: the LanguageTool engine, its address, Test connection and Allow access ask first', () => {
    const { permissions, send } = recorder();
    void chooseEngine(
      { check: 'languagetool', languageToolUrl: 'http://localhost:8081' },
      () => Promise.resolve(true),
      permissions,
    );
    expect(permissions.request).toHaveBeenCalledTimes(1);
    void testServer('http://localhost:8081', {
      permissions,
      send,
      current: () => Promise.resolve(defaultSettings()),
    });
    expect(permissions.request).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
    void requestServerAccess('http://localhost:8081', permissions);
    expect(permissions.request).toHaveBeenCalledTimes(3);
  });
});
