import { browser } from 'wxt/browser';
import { ContentScriptContext } from 'wxt/utils/content-script-context';
import { startContent } from '../../content/main';
import './style.css';

/**
 * Nib's practice page (docs/PLAN.md task 1.12): sample editors full of
 * mistakes, to try Nib and for the manual checks in docs/TESTING.md. It is an
 * extension page, so Chrome injects no content script: it runs the same
 * content code directly, and the background treats it as an enabled site.
 */

const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

/** Show the hotkey you actually have, which you may have changed (EXT-10). */
async function showHotkey(): Promise<void> {
  const hotkey = byId('practice-hotkey');
  if (!hotkey) return;
  try {
    const commands = await browser.commands.getAll();
    const shortcut = commands.find((command) => command.name === 'open-panel')?.shortcut;
    hotkey.textContent = shortcut ? shortcut : 'your Nib hotkey (none is set yet)';
  } catch {
    // Keep the default text.
  }
}

/** "Start over" puts back the sample text, as the page first loaded it. */
function keepSamples(): void {
  const editors = byId('practice-editors');
  if (!editors) return;
  const pristine = editors.cloneNode(true) as HTMLElement;
  byId('practice-reset')?.addEventListener('click', () => {
    const current = byId('practice-editors');
    current?.replaceWith(pristine.cloneNode(true));
  });
}

byId('practice-shortcuts')?.addEventListener('click', () => {
  void browser.tabs.create({ url: SHORTCUTS_URL });
});
keepSamples();
void showHotkey();

startContent(new ContentScriptContext('practice', { noScriptStartedPostMessage: true }), {
  practice: true,
});
