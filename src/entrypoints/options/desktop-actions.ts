import { browser } from 'wxt/browser';
import type { DesktopStatus } from '../../shared/messages';

/** The parts of chrome.permissions the switch needs. */
export interface NativePermissions {
  request(permissions: { permissions: string[] }): Promise<boolean>;
  remove(permissions: { permissions: string[] }): Promise<boolean>;
}

const NATIVE = { permissions: ['nativeMessaging'] };

/**
 * Turning the desktop helper on (DSK-34): the permission request must be the
 * first thing the click does (Firefox refuses one after an `await`, FFX-03),
 * then the background connects. False when you said no.
 */
export function turnOn(
  connect: () => Promise<unknown>,
  permissions: NativePermissions = browser.permissions as unknown as NativePermissions,
): Promise<boolean> {
  return permissions
    .request(NATIVE)
    .catch(() => false)
    .then(async (granted) => {
      if (granted) await connect().catch(() => undefined);
      return granted;
    });
}

/** Turning it off gives the permission back; the background disconnects (DSK-34). */
export function turnOff(
  permissions: NativePermissions = browser.permissions as unknown as NativePermissions,
): Promise<boolean> {
  return permissions.remove(NATIVE).catch(() => false);
}

/** What the state means, and what to do next, in plain words (DSK-25–DSK-28, DSK-32). */
export function describeDesktop(status: DesktopStatus): string {
  const firefox = status.browser === 'firefox';
  switch (status.state) {
    case 'off':
      return 'Off.';
    case 'connecting':
      return 'Connecting to Nib Helper…';
    case 'not-installed':
      return firefox
        ? 'Nib Helper isn’t set up for Firefox yet. Install it and choose Set up for browsers… in its menu, then click Check again.'
        : 'Nib Helper isn’t set up for this browser yet. Install it and choose Set up for browsers… in its menu with your Nib ID below, then click Check again.';
    case 'forbidden':
      return 'Nib Helper is set up for another Nib ID. Choose Set up for browsers… in its menu again, with your Nib ID below.';
    case 'not-running':
      return 'Nib Helper is set up but isn’t running. Open it: it connects within a few seconds.';
    case 'connected': {
      const helper = status.helper;
      if (!helper) return 'Connected to Nib Helper.';
      return `Connected to Nib Helper ${helper.version}. Select text in any app and press ${helper.hotkey}.`;
    }
    case 'update-helper':
      return 'Nib Helper is older than Nib. Get the helper of the same version as Nib: from a run of Nib’s Build workflow on GitHub, or build it with helper/packaging.';
    case 'update-nib':
      return 'Nib Helper is newer than Nib. Update Nib to the same version as the helper.';
    case 'failed':
      return 'Nib couldn’t reach Nib Helper after several tries. Make sure it’s running, then click Check again.';
  }
}

/** Warnings about the helper itself: its hotkey, and Accessibility on macOS (DSK-02, DSK-38). */
export function helperWarnings(status: DesktopStatus): string[] {
  const helper = status.state === 'connected' ? status.helper : undefined;
  if (!helper) return [];
  const warnings: string[] = [];
  if (helper.hotkeyState === 'taken') {
    warnings.push(
      `${helper.hotkey} is taken by another app. Choose another with Change hotkey… in Nib Helper’s menu.`,
    );
  } else if (helper.hotkeyState === 'invalid') {
    warnings.push(`Nib Helper’s saved hotkey wasn’t valid, so it uses ${helper.hotkey}.`);
  }
  if (helper.accessibility === 'missing') {
    warnings.push(
      'Allow Nib Helper in System Settings → Privacy & Security → Accessibility, so it can copy and paste.',
    );
  }
  return warnings;
}
