import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("zod under the extension's policy", () => {
  it('FFX-14: building and parsing every schema never tries eval, so Firefox reports no CSP error', async () => {
    // Record every `Function(…)` and `new Function(…)` from here on: zod's
    // probe is `new Function('')`, which the extension's policy refuses.
    const tried: string[][] = [];
    const RealFunction = Function;
    vi.stubGlobal(
      'Function',
      new Proxy(RealFunction, {
        construct(target, args: string[]) {
          tried.push(args);
          return Reflect.construct(target, args);
        },
        apply(target, self, args: string[]) {
          tried.push(args);
          return Reflect.apply(target, self, args) as unknown;
        },
      }),
    );
    // Loaded only now, after the stub: the modules that build schemas when they load.
    const { z } = await import('../../../src/shared/zod');
    const messages = await import('../../../src/shared/messages');
    const settings = await import('../../../src/shared/settings');
    await import('../../../src/engine/schemas');
    await import('../../../src/engine/languagetool');
    await import('../../../src/background/cache');
    await import('../../../src/shared/usage');
    await import('../../../src/shared/settings-file');

    expect(
      messages.requestSchema.safeParse({ type: 'site.intent', origin: 'https://a.test' }).success,
    ).toBe(true);
    expect(settings.settingsSchema.safeParse(settings.defaultSettings()).success).toBe(true);
    expect(z.object({ a: z.string() }).parse({ a: 'x' })).toEqual({ a: 'x' });
    expect(tried).toEqual([]);
    expect(z.config().jitless).toBe(true);
  });
});
