import { useEffect, useMemo, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { copyText } from '../../content/clipboard';
import { RewritePanel } from '../../content/ui/RewritePanel';
import { type BudgetState, budgetState, formatUsd } from '../../core/cost';
import { DebugToggle } from '../../debug/DebugToggle';
import { pauseEnd, pauseLabel, pauseState } from '../../core/pause';
import type { OptionsSection } from '../../shared/constants';
import { type KeyState, type ResponseOf, sendRequest } from '../../shared/messages';
import { connectRewrite } from '../../shared/rewrite-client';
import {
  FORMALITIES,
  type Formality,
  type Settings,
  createSettingsStore,
} from '../../shared/settings';
import { PRACTICE_PAGE, describeSite, originPattern } from '../../shared/sites';
import { tabAddress } from '../../shared/tab-address';
import {
  BROWSER,
  BROWSER_NAME,
  RESTRICTED_PAGES,
  clipboardKeys,
  openShortcutSettings,
} from '../../shared/platform';

/**
 * The toolbar popup (docs/PLAN.md task 1.11): the site you're on, pause,
 * today's spend and the Scratchpad. It reads settings from storage and
 * changes them only through the background.
 */

type BudgetStatus = ResponseOf<'budget.status'>;

/** NET-07: the warning from 80% of a cap (task 4.5). */
function capNote(state: BudgetState, cap: 'daily' | 'monthly'): string {
  if (state === 'warn') return ` — over 80% of your ${cap} cap`;
  return state === 'stop' ? ` — ${cap} cap reached` : '';
}

async function currentTabUrl(tabId: number | null): Promise<string | undefined> {
  try {
    // Clicking Nib's button grants activeTab, so the tab's address is readable.
    const tab =
      tabId !== null
        ? await browser.tabs.get(tabId)
        : (await browser.tabs.query({ active: true, currentWindow: true }))[0];
    return tab ? await tabAddress(tab) : undefined;
  } catch {
    return undefined;
  }
}

/** Options; at one section when an error names the setting that fixes it (task 5.5). */
function openOptions(section?: OptionsSection): void {
  void sendRequest({ type: 'options.open', ...(section ? { section } : {}) }).finally(() =>
    window.close(),
  );
}

const FORMALITY_LABEL: Record<Formality, string> = {
  casual: 'Casual',
  neutral: 'Neutral',
  formal: 'Formal',
};

/** Live checking and formality for the site you're on (task 4.2). */
function SiteControls({
  site,
  onChange,
}: {
  site: Settings['sites'][string] | undefined;
  onChange: (next: Settings['sites'][string]) => void;
}) {
  if (!site) return null;
  return (
    <div class="site-controls" data-testid="nib-popup-site-controls">
      <label class="check">
        <input
          type="checkbox"
          checked={site.live}
          onChange={(e) => onChange({ ...site, live: e.currentTarget.checked })}
        />
        Check as I type
      </label>
      <label class="inline">
        Formality{' '}
        <select
          value={site.formality}
          onChange={(e) => onChange({ ...site, formality: e.currentTarget.value as Formality })}
        >
          {FORMALITIES.map((f) => (
            <option key={f} value={f}>
              {FORMALITY_LABEL[f]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/**
 * Google Docs and other canvas editors (Phase 6d, CLP-15): Nib can't read
 * them, so the popup says how the clipboard workflow goes, with the hotkey
 * you actually have (EXT-10). The Scratchpad below still works.
 */
function CanvasSteps({ host }: { host: string }) {
  const keys = useMemo(() => clipboardKeys(), []);
  // undefined while loading; '' when no hotkey is set.
  const [hotkey, setHotkey] = useState<string | undefined>(undefined);
  useEffect(() => {
    browser.commands
      .getAll()
      .then((commands) =>
        setHotkey(commands.find((command) => command.name === 'open-panel')?.shortcut ?? ''),
      )
      .catch(() => setHotkey(''));
  }, []);
  return (
    <>
      <p>
        <strong>Rewrite here with copy and paste.</strong>
      </p>
      <ol class="steps" data-testid="nib-popup-canvas-steps">
        <li>Copy your text in your document ({keys.copy}).</li>
        <li data-testid="nib-popup-canvas-hotkey">
          {hotkey === '' ? (
            <>
              Press your Nib hotkey: none is set yet.{' '}
              <button type="button" class="link" onClick={() => void openShortcutSettings()}>
                Set one
              </button>
            </>
          ) : (
            <>
              Press <kbd>{hotkey ?? 'your Nib hotkey'}</kbd>: Nib's panel opens on the page.
            </>
          )}
        </li>
        <li>Press {keys.paste} in the panel, choose a mode, then Copy.</li>
        <li>Press {keys.paste} in your document.</li>
      </ol>
      <p class="muted">
        {host} draws its own text, so Nib can't read or change it: you paste it in and out. The
        Scratchpad below works too.
      </p>
    </>
  );
}

export function App({ tabId }: { tabId: number | null }) {
  const store = useMemo(() => createSettingsStore(), []);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [url, setUrl] = useState<string | undefined>(undefined);
  const [loaded, setLoaded] = useState(false);
  const [key, setKey] = useState<KeyState | null>(null);
  const [budget, setBudget] = useState<BudgetStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const stop = store.subscribe((next) => {
      setSettings(next);
      setNow(Date.now());
    });
    void (async () => {
      const [stored, address] = await Promise.all([store.get(), currentTabUrl(tabId)]);
      setSettings(stored);
      setUrl(address);
      setLoaded(true);
      setKey((await sendRequest({ type: 'key.status' })).state);
      setBudget(await sendRequest({ type: 'budget.status' }));
    })().catch(() => setLoaded(true));
    return stop;
  }, [store, tabId]);

  if (!loaded || !settings) return <main class="popup" aria-busy="true" />;

  const site = describeSite(url, settings, browser.runtime.getURL('/'));
  const pause = pauseState(settings, now);

  async function setSite(enabled: boolean, origin: string): Promise<void> {
    setProblem(null);
    setBusy(true);
    try {
      if (enabled) {
        // Firefox may close this popup when its prompt opens: the background
        // then turns the site on once access is given (FFX-03). Not awaited.
        if (BROWSER === 'firefox') {
          void sendRequest({ type: 'site.intent', origin }).catch(() => undefined);
        }
        // Asked first, while the click still counts as your gesture.
        const granted = await browser.permissions.request({ origins: [originPattern(origin)] });
        if (!granted) {
          setProblem(`${BROWSER_NAME} didn't give Nib access to this site.`);
          return;
        }
      }
      const result = await sendRequest({ type: 'site.toggle', origin, enabled });
      if (enabled && !result.enabled) setProblem("Couldn't turn Nib on here. Try again.");
    } catch {
      setProblem('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function setPause(until: number | null): Promise<void> {
    await sendRequest({ type: 'pause.set', until });
  }

  return (
    <main class="popup">
      <header class="popup-header">
        <h1>Nib</h1>
        <button type="button" class="link" onClick={() => openOptions()}>
          Options
        </button>
      </header>

      {key === 'missing' && settings.engine.check === 'claude' && (
        <section class="card problem" data-testid="nib-popup-key" role="alert">
          <p>Add your Claude API key to start rewriting.</p>
          <button type="button" onClick={() => openOptions('key')}>
            Add your key
          </button>
        </section>
      )}
      {key === 'missing' && settings.engine.check !== 'claude' && (
        // LTE-01: live checks run on LanguageTool without a key; only rewrites need one.
        <section class="card" data-testid="nib-popup-key" data-engine={settings.engine.check}>
          <p>Live checks use your LanguageTool server. Rewrites use Claude and need an API key.</p>
          <button type="button" class="secondary" onClick={() => openOptions('key')}>
            Add your key
          </button>
        </section>
      )}
      {key === 'invalid' && (
        <section class="card problem" data-testid="nib-popup-key" role="alert">
          <p>Your API key didn't work. Check it in Options.</p>
          <button type="button" onClick={() => openOptions('key')}>
            Check your key
          </button>
        </section>
      )}

      <section class="card" data-testid="nib-popup-site" data-kind={site.kind}>
        {site.kind === 'restricted' && (
          <>
            <p>
              <strong>Not available on this page.</strong>
            </p>
            <p class="muted">{RESTRICTED_PAGES} Use the Scratchpad below.</p>
          </>
        )}
        {site.kind === 'practice' && (
          <p>
            This is Nib's <strong>practice page</strong>. Click into a box and press the hotkey.
          </p>
        )}
        {site.kind === 'canvas' && <CanvasSteps host={site.host} />}
        {site.kind === 'enabled' && (
          <>
            <p>
              Nib is <strong>on</strong> for {site.host}.
            </p>
            <SiteControls
              site={settings.sites[site.origin]}
              onChange={(next) =>
                void store
                  .update((current) =>
                    Object.hasOwn(current.sites, site.origin)
                      ? { ...current, sites: { ...current.sites, [site.origin]: next } }
                      : current,
                  )
                  .catch(() => setProblem('Something went wrong. Try again.'))
              }
            />
            <button
              type="button"
              class="secondary"
              disabled={busy}
              onClick={() => void setSite(false, site.origin)}
            >
              Turn off for this site
            </button>
          </>
        )}
        {site.kind === 'off' && (
          <>
            <p>
              Nib is <strong>off</strong> for {site.host}. The rewrite hotkey still works here.
            </p>
            <button type="button" disabled={busy} onClick={() => void setSite(true, site.origin)}>
              Turn on for this site
            </button>
          </>
        )}
        {problem && (
          <p class="problem-text" role="alert">
            {problem}
          </p>
        )}
      </section>

      <section class="card row" data-testid="nib-popup-pause" data-state={pause}>
        {pause === 'off' && <p>Nib is switched off in Options.</p>}
        {pause === 'paused' && settings.pausedUntil !== null && (
          <>
            <p>Paused {pauseLabel(settings.pausedUntil, now)}.</p>
            <button type="button" class="secondary" onClick={() => void setPause(null)}>
              Resume
            </button>
          </>
        )}
        {pause === 'running' && (
          <>
            <button
              type="button"
              class="secondary"
              onClick={() => void setPause(pauseEnd('hour', Date.now()))}
            >
              Pause for 1 hour
            </button>
            <button
              type="button"
              class="secondary"
              onClick={() => void setPause(pauseEnd('tomorrow', Date.now()))}
            >
              Pause until tomorrow
            </button>
          </>
        )}
      </section>

      {budget && (
        <section class="card" data-testid="nib-popup-spend" data-state={budget.state}>
          <p data-testid="nib-popup-spend-day">
            Today: {formatUsd(budget.spentTodayUsd)} of {formatUsd(budget.capUsd)}
            {capNote(budgetState(budget.spentTodayUsd, budget.capUsd), 'daily')}
          </p>
          <p data-testid="nib-popup-spend-month">
            This month: {formatUsd(budget.spentMonthUsd)} of {formatUsd(budget.monthlyCapUsd)}
            {capNote(budgetState(budget.spentMonthUsd, budget.monthlyCapUsd), 'monthly')}
          </p>
        </section>
      )}

      <section class="nib-layer scratchpad" data-theme="auto" aria-label="Scratchpad">
        <RewritePanel
          source={{ kind: 'scratchpad', text: '', rich: false, tooLong: false, site: null }}
          actions={{
            copy: (text) => copyText(text, null),
            openOptions,
            close: () => window.close(),
          }}
          connect={connectRewrite}
          variant="popup"
        />
      </section>

      {/* Developer builds only (task 2.12): production builds drop it. */}
      {import.meta.env.MODE !== 'production' && <DebugToggle />}

      <footer class="popup-footer">
        <button
          type="button"
          class="link"
          onClick={() =>
            void browser.tabs.create({ url: browser.runtime.getURL(`/${PRACTICE_PAGE}`) })
          }
        >
          Practice page
        </button>
        <button type="button" class="link" onClick={() => void openShortcutSettings()}>
          Change the hotkey
        </button>
      </footer>
    </main>
  );
}
