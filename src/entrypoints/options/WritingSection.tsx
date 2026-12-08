import { useEffect, useState } from 'preact/hooks';
import { MAX_STYLE_PROFILE_CHARS } from '../../shared/constants';
import { DIALECTS, type Dialect } from '../../shared/settings';
import type { SettingsHandle } from './useSettings';

/**
 * Your writing (docs/PLAN.md task 4.4): the English you write and a short
 * style profile. Both go to Claude with every check and rewrite (PRV-08),
 * and both apply to open tabs at once (USR-06).
 */

const DIALECT_TEXT: Record<Dialect, string> = {
  'en-US': 'American English (en-US)',
  'en-GB': 'British English (en-GB)',
  'en-IN': 'Indian English (en-IN)',
  'en-AU': 'Australian English (en-AU)',
  'en-CA': 'Canadian English (en-CA)',
};

export const STYLE_EXAMPLES = [
  'Friendly but professional. Short sentences. No exclamation marks.',
  'Plain, direct English for an international team. Avoid idioms and jargon.',
  'Warm and casual with friends; I often start sentences with "And" or "But" on purpose.',
] as const;

export function WritingSection({ handle }: { handle: SettingsHandle }) {
  const { settings } = handle;
  const [style, setStyle] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (settings && style === null) setStyle(settings.styleProfile);
  }, [settings, style]);

  if (!settings || style === null) return null;
  const left = MAX_STYLE_PROFILE_CHARS - style.length;
  const changed = style !== settings.styleProfile;

  async function saveStyle(event: Event): Promise<void> {
    event.preventDefault();
    if (style === null || left < 0) return;
    const ok = await handle.update((current) => ({ ...current, styleProfile: style.trim() }));
    if (ok) setStyle(style.trim());
    setStatus(ok ? 'Style profile saved.' : 'Not saved. Try again.');
  }

  return (
    <section class="card" id="writing" aria-labelledby="writing-heading">
      <h2 id="writing-heading">Your writing</h2>
      <div class="field">
        <label for="dialect">English</label>
        <select
          id="dialect"
          value={settings.dialect}
          onChange={(e) => {
            const dialect = e.currentTarget.value as Dialect;
            void handle
              .update((current) => ({ ...current, dialect }))
              .then((ok) => setStatus(ok ? 'English variety saved.' : 'Not saved.'));
          }}
        >
          {DIALECTS.map((d) => (
            <option key={d} value={d}>
              {DIALECT_TEXT[d]}
            </option>
          ))}
        </select>
        <p class="muted">Spellings from other varieties count as mistakes.</p>
      </div>

      <form onSubmit={(e) => void saveStyle(e)} noValidate>
        <label for="style-profile">Style profile</label>
        <textarea
          id="style-profile"
          rows={4}
          value={style}
          maxLength={MAX_STYLE_PROFILE_CHARS}
          aria-describedby="style-profile-help style-profile-count"
          onInput={(e) => {
            setStyle(e.currentTarget.value);
            setStatus('');
          }}
        />
        <p id="style-profile-count" class="muted" data-testid="style-count">
          {style.length.toLocaleString('en-US')} of{' '}
          {MAX_STYLE_PROFILE_CHARS.toLocaleString('en-US')} characters
        </p>
        <p id="style-profile-help" class="muted">
          A few sentences about how you write. Nib adds them to every check and rewrite, so keep out
          anything private.
        </p>
        <details class="examples">
          <summary>Examples</summary>
          <ul class="list">
            {STYLE_EXAMPLES.map((example) => (
              <li key={example}>
                <span>{example}</span>
                <button
                  type="button"
                  class="secondary"
                  onClick={() => {
                    setStyle(example);
                    setStatus('');
                  }}
                >
                  Use this
                </button>
              </li>
            ))}
          </ul>
        </details>
        <div class="row">
          <button type="submit" disabled={!changed || left < 0}>
            Save style profile
          </button>
        </div>
      </form>
      <p class="result" role="status" aria-live="polite" data-testid="writing-result">
        {status}
      </p>
    </section>
  );
}
