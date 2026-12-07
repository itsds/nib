import { browser } from 'wxt/browser';
import { PRACTICE_PAGE } from '../../shared/sites';

const SHORTCUTS_URL = 'chrome://extensions/shortcuts';

/**
 * EXT-10: a site or the OS may already use Nib's hotkey. Chrome lets you
 * change it on its own shortcuts page, which only an extension can open.
 */
export function ShortcutSection() {
  return (
    <section class="card" aria-labelledby="shortcut-title">
      <h2 id="shortcut-title">Keyboard shortcut</h2>
      <p>
        Open Nib with <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd> (on a Mac, <kbd>Cmd</kbd>+
        <kbd>Shift</kbd>+<kbd>Space</kbd>). If a site or your computer already uses it, choose
        another one in Chrome.
      </p>
      <div class="row">
        <button type="button" onClick={() => void browser.tabs.create({ url: SHORTCUTS_URL })}>
          Change the shortcut
        </button>
        <button
          type="button"
          class="secondary"
          onClick={() =>
            void browser.tabs.create({ url: browser.runtime.getURL(`/${PRACTICE_PAGE}`) })
          }
        >
          Try it on the practice page
        </button>
      </div>
    </section>
  );
}
