import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { BudgetSection } from './BudgetSection';
import { CheckingSection } from './CheckingSection';
import { DiagnosticsSection } from './DiagnosticsSection';
import { DictionarySection } from './DictionarySection';
import { KeySection } from './KeySection';
import { ModelsSection } from './ModelsSection';
import { ShortcutSection } from './ShortcutSection';
import { SitesSection } from './SitesSection';
import { TransferSection } from './TransferSection';
import { UsageSection } from './UsageSection';
import { Welcome } from './Welcome';
import { WritingSection } from './WritingSection';
import { useSettings } from './useSettings';

/** `options.html#welcome` shows first-run setup (task 4.1); anything else, every setting. */
export const WELCOME_HASH = '#welcome';

function useHash(): [string, (next: string) => void] {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return [
    hash,
    (next) => {
      if (next) location.hash = next;
      else history.replaceState(null, '', location.pathname + location.search);
      setHash(next);
      window.scrollTo(0, 0);
    },
  ];
}

export function App() {
  const version = browser.runtime.getManifest().version;
  const handle = useSettings();
  const [hash, setHash] = useHash();
  const welcome = hash === WELCOME_HASH;

  return (
    <main class="page">
      <header class="page-header">
        <h1>Nib</h1>
        <p class="muted">Your writing assistant, powered by Claude. Version {version}.</p>
      </header>
      {welcome ? (
        <Welcome handle={handle} onExit={() => setHash('')} />
      ) : (
        <>
          {handle.settings && !handle.settings.onboarded && (
            <section class="card banner" data-testid="setup-banner">
              <p>Nib isn't set up yet. Setup takes about two minutes.</p>
              <button type="button" onClick={() => setHash(WELCOME_HASH)}>
                Start setup
              </button>
            </section>
          )}
          <KeySection />
          <SitesSection handle={handle} />
          <DictionarySection handle={handle} />
          <WritingSection handle={handle} />
          <CheckingSection handle={handle} />
          <BudgetSection handle={handle} />
          <UsageSection />
          <ModelsSection />
          <ShortcutSection />
          <TransferSection />
          <DiagnosticsSection handle={handle} />
        </>
      )}
    </main>
  );
}
