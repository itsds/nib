import { useState } from 'preact/hooks';
import {
  FORMALITIES,
  type Formality,
  type Settings,
  type SiteSettings,
} from '../../shared/settings';
import { PRESET_SITES, parseSiteInput, siteLabel } from '../../shared/sites';
import { disableOrigins, enableOrigins } from './site-actions';
import type { SettingsHandle } from './useSettings';
import { BROWSER_NAME } from '../../shared/platform';

/**
 * The sites manager (docs/PLAN.md task 4.2): every site where Nib checks as
 * you type, with its formality and its live switch; add one (Chrome asks
 * for access) or remove it (Nib gives the access back). A site whose access
 * you remove in chrome://extensions leaves this list by itself (EXT-04).
 * The popup's "Turn on for this site" adds the site you're on.
 */

export const FORMALITY_TEXT: Record<Formality, string> = {
  casual: 'Casual: only clear mistakes',
  neutral: 'Neutral',
  formal: 'Formal: also clarity and tone',
};

function SiteRow({
  origin,
  site,
  onChange,
  onRemove,
  busy,
}: {
  origin: string;
  site: SiteSettings;
  onChange: (next: SiteSettings) => void;
  onRemove: () => void;
  busy: boolean;
}) {
  const label = siteLabel(origin);
  const id = origin.replace(/[^a-z0-9]+/gi, '-');
  return (
    <li data-testid="site-row" data-origin={origin}>
      <span class="site-name">
        <strong>{label}</strong>
        {label !== new URL(origin).host && <span class="muted"> {new URL(origin).host}</span>}
      </span>
      <span class="site-controls">
        <label class="check">
          <input
            type="checkbox"
            checked={site.live}
            aria-label={`Live checking on ${label}`}
            onChange={(e) => onChange({ ...site, live: e.currentTarget.checked })}
          />
          Live checking
        </label>
        <label class="sr-only" for={`formality-${id}`}>
          Formality on {label}
        </label>
        <select
          id={`formality-${id}`}
          value={site.formality}
          onChange={(e) => onChange({ ...site, formality: e.currentTarget.value as Formality })}
        >
          {FORMALITIES.map((f) => (
            <option key={f} value={f}>
              {FORMALITY_TEXT[f]}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="secondary danger"
          disabled={busy}
          aria-label={`Remove ${label}`}
          onClick={onRemove}
        >
          Remove
        </button>
      </span>
    </li>
  );
}

export function SitesSection({ handle }: { handle: SettingsHandle }) {
  const { settings } = handle;
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);

  if (!settings) return null;
  const origins = Object.keys(settings.sites).sort((a, b) =>
    siteLabel(a).localeCompare(siteLabel(b)),
  );
  const suggestions = PRESET_SITES.filter(
    (preset) => !preset.origins.some((o) => Object.hasOwn(settings.sites, o)),
  );

  async function add(toAdd: readonly string[], name: string): Promise<void> {
    setBusy(true);
    setStatus(null);
    try {
      const { refused } = await enableOrigins(toAdd);
      setStatus(
        refused.length === 0
          ? { text: `Nib now checks on ${name}.`, ok: true }
          : { text: `${BROWSER_NAME} didn't give Nib access to ${name}.`, ok: false },
      );
      if (refused.length === 0) setDraft('');
    } finally {
      setBusy(false);
    }
  }

  async function remove(origin: string): Promise<void> {
    setBusy(true);
    setStatus(null);
    try {
      await disableOrigins([origin]);
      setStatus({ text: `Nib is off on ${siteLabel(origin)}.`, ok: true });
    } catch {
      setStatus({ text: 'Something went wrong. Try again.', ok: false });
    } finally {
      setBusy(false);
    }
  }

  function change(origin: string, next: SiteSettings): void {
    void handle.update((current: Settings) =>
      Object.hasOwn(current.sites, origin)
        ? { ...current, sites: { ...current.sites, [origin]: next } }
        : current,
    );
  }

  const typed = parseSiteInput(draft);

  return (
    <section class="card" id="sites" aria-labelledby="sites-heading">
      <h2 id="sites-heading">Sites</h2>
      <p class="muted">
        Nib checks as you type only on these sites. Everywhere else it reads nothing until you press
        the hotkey or use the right-click menu.
      </p>
      {origins.length === 0 ? (
        <p data-testid="sites-empty">No sites yet. Add one below.</p>
      ) : (
        <ul class="list sites" data-testid="sites-list">
          {origins.map((origin) => (
            <SiteRow
              key={origin}
              origin={origin}
              site={settings.sites[origin] as SiteSettings}
              busy={busy}
              onChange={(next) => change(origin, next)}
              onRemove={() => void remove(origin)}
            />
          ))}
        </ul>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (typed) void add([typed], new URL(typed).host);
        }}
        noValidate
      >
        <label for="site-add">Add a site</label>
        <div class="row">
          <input
            id="site-add"
            value={draft}
            placeholder="notion.so"
            autocomplete="off"
            spellcheck={false}
            aria-describedby="site-add-error"
            aria-invalid={draft.trim() !== '' && !typed ? true : undefined}
            onInput={(e) => {
              setDraft(e.currentTarget.value);
              setStatus(null);
            }}
          />
          <button type="submit" disabled={busy || !typed}>
            Add site
          </button>
        </div>
        <p id="site-add-error" class="error" hidden={draft.trim() === '' || typed !== null}>
          Type a web address, such as notion.so.
        </p>
      </form>

      {suggestions.length > 0 && (
        <div class="row suggestions" aria-label="Suggested sites">
          <span class="muted">Suggested:</span>
          {suggestions.map((preset) => (
            <button
              key={preset.id}
              type="button"
              class="secondary"
              disabled={busy}
              onClick={() => void add(preset.origins, preset.name)}
            >
              + {preset.name}
            </button>
          ))}
        </div>
      )}
      <p
        class={status ? (status.ok ? 'result ok' : 'result problem') : 'result'}
        role="status"
        aria-live="polite"
        data-testid="sites-result"
      >
        {status?.text}
      </p>
    </section>
  );
}
