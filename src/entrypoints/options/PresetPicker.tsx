import { useState } from 'preact/hooks';
import { PRESET_SITES, type PresetSite } from '../../shared/sites';
import type { Settings } from '../../shared/settings';
import { changePresets } from './site-actions';
import { BROWSER_NAME } from '../../shared/platform';

/**
 * The preset sites as checkboxes (PLAN 3.6: "On first run you tick which ones
 * to enable"). Saving asks the browser for access to the newly ticked sites in
 * one prompt, then turns the unticked sites off and the ticked ones on.
 */

function presetOn(settings: Settings, preset: PresetSite): boolean {
  return preset.origins.some((origin) => Object.hasOwn(settings.sites, origin));
}

export function PresetPicker({
  settings,
  submitLabel,
  onDone,
}: {
  settings: Settings;
  submitLabel: string;
  onDone?: () => void;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(PRESET_SITES.filter((p) => presetOn(settings, p)).map((p) => p.id)),
  );
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function save(event: Event) {
    event.preventDefault();
    setBusy(true);
    setStatus('');
    try {
      const add: string[] = [];
      const remove: string[] = [];
      for (const preset of PRESET_SITES) {
        const on = presetOn(settings, preset);
        if (ticked.has(preset.id) && !on) add.push(...preset.origins);
        if (!ticked.has(preset.id) && on) {
          remove.push(...preset.origins.filter((o) => Object.hasOwn(settings.sites, o)));
        }
      }
      // Access is asked before anything is awaited (FFX-03).
      const { refused } = await changePresets(add, remove);
      if (refused.length > 0) {
        setStatus(`${BROWSER_NAME} didn't give Nib access to some sites. You can add them later.`);
        return;
      }
      onDone?.();
    } catch {
      setStatus('Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)}>
      <fieldset class="presets">
        <legend>Live checking on these sites</legend>
        {PRESET_SITES.map((preset) => (
          <label class="check" key={preset.id}>
            <input
              type="checkbox"
              name="preset"
              value={preset.id}
              checked={ticked.has(preset.id)}
              onChange={(e) => {
                const next = new Set(ticked);
                if (e.currentTarget.checked) next.add(preset.id);
                else next.delete(preset.id);
                setTicked(next);
              }}
            />
            {preset.name} <span class="muted">({preset.formality})</span>
          </label>
        ))}
      </fieldset>
      <p class="muted">
        {BROWSER_NAME} asks you to allow Nib on the sites you tick. Nib reads nothing on other sites
        until you press the hotkey or use the right-click menu there.
      </p>
      <div class="row">
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
      </div>
      <p class="result problem" role="status" aria-live="polite" data-testid="presets-result">
        {status}
      </p>
    </form>
  );
}
