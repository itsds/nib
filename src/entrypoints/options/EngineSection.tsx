import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import {
  type CheckEngine,
  SERVER_URL_MESSAGES,
  isLocalServer,
  normalizeServerUrl,
  serverPattern,
  usesLanguageTool,
} from '../../shared/engine-settings';
import { ERROR_INFO } from '../../shared/errors';
import {
  type ServerTestOutcome,
  chooseEngine,
  requestServerAccess,
  testServer,
} from './engine-actions';
import type { SettingsHandle } from './useSettings';
import { BROWSER_NAME } from '../../shared/platform';

/**
 * Options → Checking engine (Phase 6c, task 6c.5): which engine underlines
 * mistakes as you type, and where your LanguageTool server is. Rewrites
 * always use Claude. Chrome is asked for access to the server when you
 * choose LanguageTool or hybrid, change the address, click Test connection
 * or Allow access, never at install (LTE-08).
 */

const ENGINES: readonly { id: CheckEngine; name: string; help: string }[] = [
  {
    id: 'claude',
    name: 'Claude (default)',
    help: 'Sends the paragraph you are writing to Anthropic with your API key. Finds spelling, grammar, punctuation, word choice, clarity and tone. Costs a little per check.',
  },
  {
    id: 'languagetool',
    name: 'LanguageTool',
    help: 'Sends it only to your LanguageTool server. No API key, no cost. Finds spelling, grammar, punctuation and some style; no tone.',
  },
  {
    id: 'hybrid',
    name: 'Hybrid',
    help: 'Spelling, grammar and punctuation from your LanguageTool server; word choice, clarity and tone from Claude. Without a key, only LanguageTool’s half runs.',
  },
];

type Status = { text: string; ok: boolean } | null;

function testText(result: ServerTestOutcome): Status {
  if (result.ok) {
    return {
      text: `✓ LanguageTool ${result.version} answered in ${result.latencyMs} ms.`,
      ok: true,
    };
  }
  return { text: ERROR_INFO[result.code].message, ok: false };
}

/** Whether Chrome lets Nib reach the server at this address, kept up to date. */
function useAccess(url: string | null): boolean | null {
  const [granted, setGranted] = useState<boolean | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const read = () => {
      browser.permissions
        .contains({ origins: [serverPattern(url)] })
        .then((value) => {
          if (live) setGranted(value);
        })
        .catch(() => {
          if (live) setGranted(false);
        });
    };
    read();
    browser.permissions.onAdded.addListener(read);
    browser.permissions.onRemoved.addListener(read);
    return () => {
      live = false;
      browser.permissions.onAdded.removeListener(read);
      browser.permissions.onRemoved.removeListener(read);
    };
  }, [url]);
  return granted;
}

export function EngineSection({ handle }: { handle: SettingsHandle }) {
  const { settings } = handle;
  const saved = settings?.engine ?? null;
  // What you typed; until then, the saved address. Read in the same render as
  // the settings, so `options.html#engine` finds this section's heading.
  const [draft, setAddress] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  const access = useAccess(saved?.languageToolUrl ?? null);

  if (!saved) return null;
  const engine = saved;
  const address = draft ?? engine.languageToolUrl;

  const typed = normalizeServerUrl(address);
  const addressError = typed.ok ? null : SERVER_URL_MESSAGES[typed.problem];
  const changed = typed.ok && typed.url !== engine.languageToolUrl;

  async function choose(check: CheckEngine): Promise<void> {
    if (check === engine.check) return;
    setStatus(null);
    const outcome = await chooseEngine(
      { check, languageToolUrl: engine.languageToolUrl },
      (change) => handle.update(change),
    );
    const name = ENGINES.find((e) => e.id === check)?.name ?? check;
    if (outcome === 'saved') {
      setStatus({ text: `Live checks now use ${name.replace(' (default)', '')}.`, ok: true });
    } else if (outcome === 'refused') {
      setStatus({
        text: `${BROWSER_NAME} didn’t give Nib access to your LanguageTool server, so the engine didn’t change.`,
        ok: false,
      });
    } else {
      setStatus({ text: 'Not saved. Try again.', ok: false });
    }
  }

  async function saveAddress(): Promise<void> {
    if (!typed.ok) return;
    setStatus(null);
    const outcome = await chooseEngine(
      { check: engine.check, languageToolUrl: typed.url },
      (change) => handle.update(change),
    );
    if (outcome === 'saved') {
      setAddress(typed.url);
      setStatus({ text: 'Address saved.', ok: true });
    } else if (outcome === 'refused') {
      setStatus({
        text: `${BROWSER_NAME} didn’t give Nib access to that server, so the address didn’t change.`,
        ok: false,
      });
    } else {
      setStatus({ text: 'Not saved. Try again.', ok: false });
    }
  }

  async function test(): Promise<void> {
    if (!typed.ok) return;
    setBusy(true);
    setStatus({ text: 'Testing…', ok: true });
    try {
      setStatus(testText(await testServer(typed.url, { current: () => handle.store.get() })));
    } finally {
      setBusy(false);
    }
  }

  async function allow(): Promise<void> {
    const granted = await requestServerAccess(engine.languageToolUrl);
    setStatus(
      granted
        ? { text: 'Access allowed. Live checks can reach your server.', ok: true }
        : {
            text: `${BROWSER_NAME} didn’t give Nib access. Live checks can’t reach your server.`,
            ok: false,
          },
    );
  }

  const needsAccess = usesLanguageTool(engine.check) && access === false;

  return (
    <section class="card" id="engine" aria-labelledby="engine-heading">
      <h2 id="engine-heading">Checking engine</h2>
      <p class="muted">
        What underlines mistakes as you type. Rewrites always use Claude and need your API key.
      </p>
      <fieldset>
        <legend>Live checks use</legend>
        {ENGINES.map((choice) => (
          <label class="check choice" key={choice.id}>
            <input
              type="radio"
              name="engine"
              value={choice.id}
              checked={engine.check === choice.id}
              onChange={() => void choose(choice.id)}
            />
            <span>
              <strong>{choice.name}</strong>
              <span class="muted">{choice.help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void saveAddress();
        }}
        noValidate
      >
        <label for="languagetool-url">Your LanguageTool server</label>
        <div class="row">
          <input
            id="languagetool-url"
            value={address}
            spellcheck={false}
            autocomplete="off"
            inputMode="url"
            aria-invalid={addressError ? true : undefined}
            aria-describedby="languagetool-url-help languagetool-url-error"
            onInput={(e) => {
              setAddress(e.currentTarget.value);
              setStatus(null);
            }}
          />
          <button type="submit" disabled={!changed}>
            Save address
          </button>
          <button
            type="button"
            class="secondary"
            disabled={!typed.ok || busy}
            onClick={() => void test()}
          >
            Test connection
          </button>
        </div>
        <p id="languagetool-url-help" class="muted">
          For example http://localhost:8081, a server on this computer (the Docker command is in the
          user guide). Plain http only works on this computer; use https for another one.
          {typed.ok &&
            (isLocalServer(typed.url)
              ? ' Your text stays on this computer.'
              : ' Your text goes to that computer over https.')}
        </p>
        <p id="languagetool-url-error" class="error" hidden={!addressError}>
          {addressError}
        </p>
      </form>

      {needsAccess && (
        <div class="row" data-testid="engine-access">
          <p class="problem">{BROWSER_NAME} hasn’t given Nib access to your LanguageTool server.</p>
          <button type="button" onClick={() => void allow()}>
            Allow access
          </button>
        </div>
      )}
      <p
        class={status ? (status.ok ? 'result ok' : 'result problem') : 'result'}
        role="status"
        aria-live="polite"
        data-testid="engine-result"
      >
        {status?.text}
      </p>
    </section>
  );
}
