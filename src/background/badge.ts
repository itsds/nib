import type { KeyState } from '../shared/messages';

/** The parts of chrome.action used for the toolbar badge. */
export interface BadgeApi {
  setBadgeText(details: { text: string }): Promise<void>;
  setBadgeBackgroundColor(details: { color: string }): Promise<void>;
  setTitle(details: { title: string }): Promise<void>;
}

const TITLES: Record<KeyState, string> = {
  missing: 'Nib: add your API key',
  invalid: 'Nib: your API key was rejected',
  unknown: 'Nib',
  valid: 'Nib',
};

/** "!" on the toolbar icon while there is no key or the key was rejected (NET-01, NET-02). */
export async function showKeyState(action: BadgeApi, state: KeyState): Promise<void> {
  const problem = state === 'missing' || state === 'invalid';
  if (problem) await action.setBadgeBackgroundColor({ color: '#c62828' });
  await action.setBadgeText({ text: problem ? '!' : '' });
  await action.setTitle({ title: TITLES[state] });
}
