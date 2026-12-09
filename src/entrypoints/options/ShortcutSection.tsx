import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { COMMAND_NAMES } from '../../shared/log';
import { PRACTICE_PAGE } from '../../shared/sites';
import { SHORTCUTS_PAGE, openShortcutSettings } from '../../shared/platform';

/** What each hotkey does, in the words of this page. */
const ACTIONS: Readonly<Record<(typeof COMMAND_NAMES)[number], string>> = {
  'open-panel': 'Open or close the rewrite panel',
  'next-issue': 'Jump to the next underline and open its card',
  'toggle-site': 'Turn checking as you type on or off for the site you are on',
};

interface Shortcut {
  name: (typeof COMMAND_NAMES)[number];
  keys: string;
}

function isCommandName(name: string | undefined): name is Shortcut['name'] {
  return (COMMAND_NAMES as readonly (string | undefined)[]).includes(name);
}

/**
 * Keyboard shortcuts (docs/PLAN.md task 4.10, EXT-10): Nib's hotkeys as
 * the browser has them now, read with `commands.getAll` and again when you
 * come back from its shortcuts page, which only an extension can open
 * (Firefox: `commands.openShortcutSettings`, FFX-05).
 * A site or the OS may already use a key; "Turn checking as you type on or
 * off" has no key until you choose one.
 */
export function ShortcutSection() {
  const [shortcuts, setShortcuts] = useState<Shortcut[] | null>(null);

  useEffect(() => {
    const load = () => {
      browser.commands
        .getAll()
        .then((commands) => {
          const known = commands.filter((c) => isCommandName(c.name));
          setShortcuts(
            COMMAND_NAMES.filter((name) => known.some((c) => c.name === name)).map((name) => ({
              name,
              keys: known.find((c) => c.name === name)?.shortcut ?? '',
            })),
          );
        })
        .catch(() => setShortcuts([]));
    };
    load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', load);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', load);
    };
  }, []);

  return (
    <section class="card" id="shortcuts" aria-labelledby="shortcut-title">
      <h2 id="shortcut-title">Keyboard shortcuts</h2>
      {shortcuts && shortcuts.length > 0 && (
        <table data-testid="shortcuts">
          <thead>
            <tr>
              <th scope="col">Action</th>
              <th scope="col">Shortcut</th>
            </tr>
          </thead>
          <tbody>
            {shortcuts.map(({ name, keys }) => (
              <tr key={name} data-command={name}>
                <th scope="row">{ACTIONS[name]}</th>
                <td>{keys ? <kbd>{keys}</kbd> : <span class="muted">Not set</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>
        If a site or your computer already uses one of these, or you want a key for one that has
        none, choose it on {SHORTCUTS_PAGE}. This list updates when you come back.
      </p>
      <div class="row">
        <button type="button" onClick={() => void openShortcutSettings()}>
          Change the shortcuts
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
