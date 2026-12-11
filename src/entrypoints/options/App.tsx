import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { OPTIONS_SECTIONS, type OptionsSection } from '../../shared/constants';
import { BudgetSection } from './BudgetSection';
import { CheckingSection } from './CheckingSection';
import { DesktopSection } from './DesktopSection';
import { DiagnosticsSection } from './DiagnosticsSection';
import { EngineSection } from './EngineSection';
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

/** `options.html#budget`: the section an error's button opened Options at (task 5.5). */
export function sectionOf(hash: string): OptionsSection | null {
  const id = hash.slice(1);
  return (OPTIONS_SECTIONS as readonly string[]).includes(id) ? (id as OptionsSection) : null;
}

/**
 * Brings the section into view and moves focus to its heading, so a screen
 * reader starts there. The address is cleared after, so the next button
 * that opens the same section moves there again.
 */
function useSection(hash: string, ready: boolean): void {
  const section = sectionOf(hash);
  useEffect(() => {
    if (!section || !ready) return;
    const heading = document.getElementById(section)?.querySelector('h2');
    if (!heading) return;
    heading.setAttribute('tabindex', '-1');
    heading.focus({ preventScroll: true });
    heading.closest('section')?.scrollIntoView({ block: 'start' });
    history.replaceState(null, '', location.pathname + location.search);
  }, [section, ready]);
}

export function App() {
  const version = browser.runtime.getManifest().version;
  const handle = useSettings();
  const [hash, setHash] = useHash();
  const welcome = hash === WELCOME_HASH;
  useSection(hash, handle.settings !== null);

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
          <EngineSection handle={handle} />
          <BudgetSection handle={handle} />
          <UsageSection />
          <ModelsSection />
          <ShortcutSection />
          <DesktopSection />
          <TransferSection />
          <DiagnosticsSection handle={handle} />
        </>
      )}
    </main>
  );
}
