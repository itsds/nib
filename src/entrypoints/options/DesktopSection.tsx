import { useEffect, useState } from 'preact/hooks';
import { type DesktopStatus, sendRequest } from '../../shared/messages';
import { describeDesktop, helperWarnings, turnOff, turnOn } from './desktop-actions';

/** How often the section asks the background while it is open. */
const POLL_MS = 2000;

/**
 * Options → Desktop helper (docs/PLAN.md task 6b.5): rewrite in any desktop
 * app through Nib Helper. The switch is the optional `nativeMessaging`
 * permission (DSK-34); the state says what to do next (DSK-25–DSK-28,
 * DSK-32); your Nib ID is what the helper's Set up asks for (DSK-45).
 */
export function DesktopSection() {
  const [status, setStatus] = useState<DesktopStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);

  const load = () =>
    sendRequest({ type: 'desktop.status' })
      .then(setStatus)
      .catch(() => undefined);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, []);

  const connect = () =>
    sendRequest({ type: 'desktop.connect' })
      .then(setStatus)
      .catch(() => undefined);

  const onSwitch = (event: Event) => {
    const on = (event.currentTarget as HTMLInputElement).checked;
    setRefused(false);
    setBusy(true);
    // The permission request comes first in the click (FFX-03).
    const done = on ? turnOn(connect) : turnOff();
    void done.then((ok) => {
      if (on && !ok) setRefused(true);
      setBusy(false);
      void load();
    });
  };

  const copyId = () => {
    if (!status) return;
    void navigator.clipboard
      .writeText(status.extensionId)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  const on = status?.on ?? false;
  const warnings = status ? helperWarnings(status) : [];
  const firefox = status?.browser === 'firefox';

  return (
    <section class="card" id="desktop" aria-labelledby="desktop-heading" data-testid="desktop">
      <h2 id="desktop-heading">Desktop helper</h2>
      <p class="muted">
        Rewrite text in any app on your computer (Word, Notepad, TextEdit, the Slack or Claude app):
        select it, press the helper’s hotkey and pick a mode. Nib does the rewrite here, with your
        key, settings and budget, and Nib Helper pastes it back. Nib Helper is a separate program
        for Windows and macOS: download it from a run of Nib’s Build workflow on GitHub, or build it
        yourself with <code>helper/packaging</code>.
      </p>
      <label class="check">
        <input
          type="checkbox"
          checked={on}
          disabled={busy || status === null}
          onChange={onSwitch}
          data-testid="desktop-switch"
        />{' '}
        Use Nib Helper
      </label>
      {refused && (
        <p role="alert" class="error" data-testid="desktop-refused">
          The browser didn’t allow Nib to talk to Nib Helper, so it stays off.
        </p>
      )}
      {status && on && (
        <>
          <p role="status" data-testid="desktop-state" data-state={status.state}>
            {describeDesktop(status)}
          </p>
          {warnings.map((warning) => (
            <p key={warning} class="error" data-testid="desktop-warning">
              {warning}
            </p>
          ))}
          <button type="button" onClick={() => void connect()} data-testid="desktop-check">
            Check again
          </button>
        </>
      )}
      {status && (
        <div class="field">
          <span>Your Nib ID</span>{' '}
          {firefox ? (
            <span class="muted" data-testid="desktop-id">
              Firefox needs none.
            </span>
          ) : (
            <>
              <code data-testid="desktop-id">{status.extensionId}</code>{' '}
              <button type="button" onClick={copyId} data-testid="desktop-copy">
                {copied ? 'Copied' : 'Copy'}
              </button>
            </>
          )}
        </div>
      )}
      <details>
        <summary>Set up Nib Helper</summary>
        <ol>
          <li>Turn on Use Nib Helper above{firefox ? '' : ' and copy your Nib ID'}.</li>
          <li>
            Windows: download <code>nib-helper-…-windows.zip</code>, extract{' '}
            <code>nib-helper.exe</code> to a folder that stays (for example{' '}
            <code>%LOCALAPPDATA%\Programs\Nib</code>) and open it. macOS: download{' '}
            <code>nib-helper-…-macos.zip</code>, move Nib Helper to Applications and open it; if
            macOS won’t open it, click Open Anyway in System Settings → Privacy & Security.
          </li>
          <li>
            In the helper’s menu (the pen nib in the notification area or the menu bar), choose Set
            up for browsers…{firefox ? '' : ' and paste your Nib ID'}. Then click Check again here.
          </li>
          <li>macOS: allow Nib Helper in System Settings → Privacy & Security → Accessibility.</li>
          <li>
            Select text in any app and press Ctrl+Alt+Space (Windows) or Ctrl+Shift+Space (macOS).
          </li>
        </ol>
      </details>
    </section>
  );
}
