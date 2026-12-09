import { useRef, useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { formatUsd, localDay } from '../../core/cost';
import { plural } from '../../shared/dictionary';
import { sendRequest } from '../../shared/messages';
import { MAX_FILE_BYTES, describeRefusal, parseSettingsFile } from '../../shared/settings-file';
import { originPattern, siteLabel } from '../../shared/sites';
import { downloadText, readTextFile } from './files';
import { BROWSER_NAME } from '../../shared/platform';

/**
 * Back up and move settings (docs/PLAN.md task 4.8, EXT-06): export your
 * settings as a JSON file, with your API key only if you tick it, and
 * import one on another computer or Chrome profile. An import is checked
 * whole and refused if anything in the file is wrong; Chrome asks once for
 * the file's sites.
 */

interface Preview {
  name: string;
  text: string;
  sites: string[];
  dictionary: number;
  styleChars: number;
  budget: string;
  withKey: boolean;
}

type Status = { text: string; ok: boolean } | null;

export function TransferSection() {
  const [includeKey, setIncludeKey] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function exportSettings(): Promise<void> {
    setStatus(null);
    try {
      const { text, withKey } = await sendRequest({ type: 'settings.export', includeKey });
      downloadText(`nib-settings-${localDay(Date.now())}.json`, text, 'application/json');
      setStatus(
        withKey
          ? { text: 'Exported with your API key. Keep the file private.', ok: true }
          : { text: 'Exported without your API key.', ok: true },
      );
    } catch {
      setStatus({ text: "Couldn't export. Try again.", ok: false });
    }
  }

  async function chooseFile(file: File): Promise<void> {
    setPreview(null);
    if (file.size > MAX_FILE_BYTES) {
      setStatus({ text: 'This file is too large to be a Nib settings file.', ok: false });
      return;
    }
    const text = await readTextFile(file);
    const parsed = parseSettingsFile(text);
    if (!parsed.ok) {
      setStatus({ text: describeRefusal(parsed), ok: false });
      return;
    }
    const { settings } = parsed;
    setStatus(null);
    setPreview({
      name: file.name,
      text,
      sites: Object.keys(settings.sites),
      dictionary: settings.dictionary.length,
      styleChars: settings.styleProfile.length,
      budget: `${formatUsd(settings.budget.dailyUsd)} a day, ${formatUsd(settings.budget.monthlyUsd)} a month`,
      withKey: parsed.apiKey !== undefined,
    });
  }

  function importSettings(): void {
    if (!preview) return;
    const { text, sites } = preview;
    setBusy(true);
    // Chrome asks for the sites now, while the click still counts as your gesture.
    const access =
      sites.length > 0
        ? browser.permissions.request({ origins: sites.map(originPattern) }).catch(() => false)
        : Promise.resolve(true);
    void access
      .then(() => sendRequest({ type: 'settings.import', text }))
      .then((result) => {
        if (result.result === 'refused') {
          setStatus({ text: result.message, ok: false });
          return;
        }
        const parts = [`Imported. Nib checks on ${plural(result.sites, 'site', 'sites')}.`];
        if (result.needAccess.length) {
          parts.push(
            `${BROWSER_NAME} didn't give access to ${result.needAccess.map(siteLabel).join(', ')}: add them under Sites.`,
          );
        }
        if (result.key) parts.push('Your API key was imported: test it under Anthropic API key.');
        setStatus({ text: parts.join(' '), ok: result.needAccess.length === 0 });
        setPreview(null);
      })
      .catch(() => setStatus({ text: "Couldn't import. Nothing was changed.", ok: false }))
      .finally(() => setBusy(false));
  }

  return (
    <section class="card" id="transfer" aria-labelledby="transfer-heading">
      <h2 id="transfer-heading">Back up and move settings</h2>
      <p class="muted">
        A settings file holds your sites, dictionary, style profile, checking and model choices and
        budget. Use it as a backup, or to set up Nib in another {BROWSER_NAME} profile or on another
        computer.
      </p>
      <label class="check">
        <input
          type="checkbox"
          checked={includeKey}
          onChange={(e) => setIncludeKey(e.currentTarget.checked)}
        />
        Include my API key (anyone with the file can then use it)
      </label>
      <div class="row">
        <button type="button" onClick={() => void exportSettings()}>
          Export settings
        </button>
        <button type="button" class="secondary" onClick={() => fileRef.current?.click()}>
          Import settings…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="settings-file"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void chooseFile(file);
          }}
        />
      </div>

      {preview && (
        <div class="preview" data-testid="import-preview">
          <p>
            <strong>{preview.name}</strong> holds:
          </p>
          <ul>
            <li>
              {preview.sites.length
                ? `${plural(preview.sites.length, 'site', 'sites')}: ${preview.sites.map(siteLabel).join(', ')}`
                : 'no sites'}
            </li>
            <li>{plural(preview.dictionary, 'dictionary entry', 'dictionary entries')}</li>
            <li>
              {preview.styleChars
                ? `a style profile (${preview.styleChars.toLocaleString('en-US')} characters)`
                : 'no style profile'}
            </li>
            <li>a budget of {preview.budget}</li>
            {preview.withKey && <li>an API key</li>}
          </ul>
          <p>
            Importing replaces all your current settings{preview.withKey ? ' and your key' : ''}.
          </p>
          <div class="row">
            <button type="button" disabled={busy} onClick={importSettings}>
              Import
            </button>
            <button
              type="button"
              class="secondary"
              disabled={busy}
              onClick={() => setPreview(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <p
        class={status ? (status.ok ? 'result ok' : 'result problem') : 'result'}
        role="status"
        aria-live="polite"
        data-testid="transfer-result"
      >
        {status?.text}
      </p>
    </section>
  );
}
