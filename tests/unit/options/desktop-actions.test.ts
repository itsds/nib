import { describe, expect, it, vi } from 'vitest';
import {
  describeDesktop,
  helperWarnings,
  turnOff,
  turnOn,
} from '../../../src/entrypoints/options/desktop-actions';
import type { DesktopStatus } from '../../../src/shared/messages';

function permissions(granted: boolean | Error = true) {
  const order: string[] = [];
  return {
    order,
    request: vi.fn((_: { permissions: string[] }) => {
      order.push('request');
      return granted instanceof Error ? Promise.reject(granted) : Promise.resolve(granted);
    }),
    remove: vi.fn((_: { permissions: string[] }) => {
      order.push('remove');
      return Promise.resolve(true);
    }),
  };
}

const status = (patch: Partial<DesktopStatus>): DesktopStatus => ({
  on: true,
  state: 'connected',
  extensionId: 'abcdefghijklmnopabcdefghijklmnop',
  browser: 'chrome',
  ...patch,
});

const helper = {
  version: '1.4.0',
  protocol: 1,
  os: 'windows' as const,
  hotkey: 'Ctrl+Alt+Space',
  hotkeyState: 'ok' as const,
  accessibility: 'not-needed' as const,
};

describe('Options → Desktop helper', () => {
  it('DSK-34: on asks for nativeMessaging first, then connects', async () => {
    const p = permissions(true);
    const connect = vi.fn(() => {
      p.order.push('connect');
      return Promise.resolve();
    });
    expect(await turnOn(connect, p)).toBe(true);
    expect(p.request).toHaveBeenCalledWith({ permissions: ['nativeMessaging'] });
    expect(p.order).toEqual(['request', 'connect']);
  });

  it('DSK-34: no to the permission (or an error) connects nothing', async () => {
    for (const answer of [false, new Error('no gesture')]) {
      const connect = vi.fn(() => Promise.resolve());
      expect(await turnOn(connect, permissions(answer))).toBe(false);
      expect(connect).not.toHaveBeenCalled();
    }
  });

  it('DSK-34: off gives the permission back', async () => {
    const p = permissions();
    expect(await turnOff(p)).toBe(true);
    expect(p.remove).toHaveBeenCalledWith({ permissions: ['nativeMessaging'] });
  });

  it('DSK-27: not set up says how, with the ID for Chrome and none for Firefox', () => {
    expect(describeDesktop(status({ state: 'not-installed' }))).toMatch(
      /Set up for browsers… in its menu with your Nib ID/,
    );
    expect(describeDesktop(status({ state: 'not-installed', browser: 'firefox' }))).not.toMatch(
      /Nib ID/,
    );
  });

  it('DSK-28: set up for another ID says to set up again with this one', () => {
    expect(describeDesktop(status({ state: 'forbidden' }))).toMatch(/another Nib ID.*again/);
  });

  it('DSK-26: the helper not running says to open it', () => {
    expect(describeDesktop(status({ state: 'not-running' }))).toMatch(/isn’t running\. Open it/);
  });

  it('DSK-32: a protocol mismatch says which one to update, and where the helper comes from', () => {
    expect(describeDesktop(status({ state: 'update-helper' }))).toBe(
      'Nib Helper is older than Nib. Get the helper of the same version as Nib: from a run of Nib’s Build workflow on GitHub, or build it with helper/packaging.',
    );
    expect(describeDesktop(status({ state: 'update-nib' }))).toBe(
      'Nib Helper is newer than Nib. Update Nib to the same version as the helper.',
    );
  });

  it('DSK-02: connected names the hotkey, and warns when it is taken', () => {
    expect(describeDesktop(status({ helper }))).toMatch(/press Ctrl\+Alt\+Space/);
    expect(helperWarnings(status({ helper }))).toEqual([]);
    expect(helperWarnings(status({ helper: { ...helper, hotkeyState: 'taken' } }))[0]).toMatch(
      /Ctrl\+Alt\+Space is taken by another app\. Choose another with Change hotkey…/,
    );
  });

  it('DSK-38: macOS without Accessibility says where to allow it', () => {
    const mac = {
      ...helper,
      os: 'macos' as const,
      hotkey: 'Ctrl+Shift+Space',
      accessibility: 'missing' as const,
    };
    expect(helperWarnings(status({ helper: mac }))[0]).toMatch(
      /Privacy & Security → Accessibility/,
    );
  });

  it('every state has words', () => {
    for (const state of [
      'off',
      'connecting',
      'not-installed',
      'forbidden',
      'not-running',
      'connected',
      'update-helper',
      'update-nib',
      'failed',
    ] as const) {
      expect(describeDesktop(status({ state })).length).toBeGreaterThan(3);
      // There are no releases (PLAN D-12): no state sends you to one.
      expect(describeDesktop(status({ state }))).not.toMatch(/release/i);
    }
  });

  it('DSK-45: a new Nib ID: Options says to set up again with the ID it shows', () => {
    const text = describeDesktop(
      status({ state: 'forbidden', extensionId: 'ponmlkjihgfedcbaponmlkjihgfedcba' }),
    );
    expect(text).toContain('Set up for browsers…');
    expect(text).toContain('your Nib ID below');
  });
});
