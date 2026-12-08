import { useEffect, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { diagnosticsReport } from '../../shared/diagnostics-report';
import { type ResponseOf, sendRequest } from '../../shared/messages';
import type { SettingsHandle } from './useSettings';

/**
 * Diagnostics (docs/PLAN.md task 4.7): the last 200 events Nib logged, with
 * "Copy diagnostics" for a bug report. Events hold names, numbers, error
 * codes, model IDs and site addresses only: never your text, never the key
 * (PRV-04). They are kept in memory until the browser closes.
 */

type Entry = ResponseOf<'diag.list'>['entries'][number];

function clock(t: number): string {
  return new Date(t).toLocaleTimeString('en-GB', { hour12: false });
}

function details(meta: Entry['meta']): string {
  return Object.entries(meta)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ');
}

export function DiagnosticsSection({ handle }: { handle: SettingsHandle }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);

  async function load(): Promise<void> {
    try {
      setEntries((await sendRequest({ type: 'diag.list' })).entries);
    } catch {
      setStatus({ text: "Couldn't read the diagnostics. Try Refresh.", ok: false });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function copy(): Promise<void> {
    if (!handle.settings) return;
    try {
      const [list, key] = await Promise.all([
        sendRequest({ type: 'diag.list' }),
        sendRequest({ type: 'key.status' }),
      ]);
      setEntries(list.entries);
      const report = diagnosticsReport({
        version: browser.runtime.getManifest().version,
        userAgent: navigator.userAgent,
        keyState: key.state,
        settings: handle.settings,
        entries: list.entries,
        now: Date.now(),
      });
      await navigator.clipboard.writeText(report);
      setStatus({ text: 'Copied. Paste it into your bug report.', ok: true });
    } catch {
      setStatus({ text: "Couldn't copy. Try again.", ok: false });
    }
  }

  async function clear(): Promise<void> {
    try {
      await sendRequest({ type: 'diag.clear' });
      setEntries([]);
      setStatus({ text: 'Cleared.', ok: true });
    } catch {
      setStatus({ text: "Couldn't clear. Try again.", ok: false });
    }
  }

  const shown = entries ? [...entries].reverse() : [];
  return (
    <section class="card" id="diagnostics" aria-labelledby="diagnostics-heading">
      <h2 id="diagnostics-heading">Diagnostics</h2>
      <p class="muted">
        The last 200 things Nib did, for bug reports: event names, timings, token counts, error
        codes, models and site addresses. Never your text and never your key. Kept until you close
        the browser.
      </p>
      <div class="row">
        <button type="button" onClick={() => void copy()}>
          Copy diagnostics
        </button>
        <button type="button" class="secondary" onClick={() => void load()}>
          Refresh
        </button>
        <button
          type="button"
          class="secondary"
          disabled={!entries?.length}
          onClick={() => void clear()}
        >
          Clear
        </button>
      </div>
      <p
        class={status ? (status.ok ? 'result ok' : 'result problem') : 'result'}
        role="status"
        aria-live="polite"
        data-testid="diag-result"
      >
        {status?.text}
      </p>
      {entries && entries.length === 0 && <p data-testid="diag-empty">No events yet.</p>}
      {shown.length > 0 && (
        <div class="scroll">
          <table data-testid="diag-list">
            <caption class="sr-only">Events, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Level</th>
                <th scope="col">Event</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry, index) => (
                <tr key={`${entry.t}-${index}`} data-level={entry.level}>
                  <td>{clock(entry.t)}</td>
                  <td>{entry.level}</td>
                  <td>{entry.event}</td>
                  <td class="details">{details(entry.meta)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
