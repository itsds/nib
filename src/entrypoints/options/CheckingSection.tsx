import { useEffect, useState } from 'preact/hooks';
import { DEBOUNCE_MAX_MS, DEBOUNCE_MIN_MS } from '../../shared/constants';
import { CATEGORIES, type Category, type Settings } from '../../shared/settings';
import type { SettingsHandle } from './useSettings';
import { BROWSER_NAME } from '../../shared/platform';

/**
 * What live checking underlines and when (docs/PLAN.md task 4.4): the types
 * of mistake, how sure Nib must be, and how long it waits after you stop
 * typing. A card's "Turn off this type" unticks a type here (USR-02). Every
 * change applies to open tabs at once (USR-06).
 */

const CATEGORY_TEXT: Record<Category, { name: string; help: string }> = {
  spelling: { name: 'Spelling', help: 'Typos and misspelled words (red).' },
  grammar: { name: 'Grammar', help: 'Agreement, tense, missing or extra words (red).' },
  punctuation: { name: 'Punctuation', help: 'Commas, apostrophes, full stops (red).' },
  word_choice: { name: 'Word choice', help: 'A wrong or confusable word (blue).' },
  clarity: { name: 'Clarity', help: 'Wordy or unclear phrasing (blue).' },
  tone: { name: 'Tone', help: 'Too blunt, too casual or too formal for the site (violet).' },
};

export function CheckingSection({ handle }: { handle: SettingsHandle }) {
  const { settings } = handle;
  const [debounce, setDebounce] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (settings && debounce === null) setDebounce(String(settings.ui.debounceMs));
  }, [settings, debounce]);

  if (!settings || debounce === null) return null;

  function save(change: (current: Settings) => Settings, done: string): void {
    void handle.update(change).then((ok) => setStatus(ok ? done : 'Not saved. Try again.'));
  }

  const ms = Number(debounce);
  const debounceValid = /^\d+$/.test(debounce) && ms >= DEBOUNCE_MIN_MS && ms <= DEBOUNCE_MAX_MS;

  return (
    <section class="card" id="checking" aria-labelledby="checking-heading">
      <h2 id="checking-heading">Live checking</h2>
      <fieldset>
        <legend>What to underline</legend>
        {CATEGORIES.map((category) => (
          <label class="check" key={category}>
            <input
              type="checkbox"
              checked={settings.categories[category]}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                save(
                  (current) => ({
                    ...current,
                    categories: { ...current.categories, [category]: on },
                  }),
                  `${CATEGORY_TEXT[category].name} ${on ? 'on' : 'off'}.`,
                );
              }}
            />
            <span>
              {CATEGORY_TEXT[category].name}{' '}
              <span class="muted">{CATEGORY_TEXT[category].help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset>
        <legend>How sure Nib must be</legend>
        <label class="check">
          <input
            type="radio"
            name="confidence"
            checked={settings.minConfidence === 'high'}
            onChange={() =>
              save((current) => ({ ...current, minConfidence: 'high' }), 'Only clear mistakes.')
            }
          />
          Only clear mistakes (recommended)
        </label>
        <label class="check">
          <input
            type="radio"
            name="confidence"
            checked={settings.minConfidence === 'medium'}
            onChange={() =>
              save((current) => ({ ...current, minConfidence: 'medium' }), 'Also likely mistakes.')
            }
          />
          Also likely mistakes (more underlines, some of them matters of taste)
        </label>
      </fieldset>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!debounceValid) return;
          save(
            (current) => ({ ...current, ui: { ...current.ui, debounceMs: ms } }),
            'Pause length saved.',
          );
        }}
        noValidate
      >
        <label for="debounce">Check after you pause for (milliseconds)</label>
        <div class="row">
          <input
            id="debounce"
            class="short"
            inputMode="numeric"
            value={debounce}
            aria-invalid={debounceValid ? undefined : true}
            aria-describedby="debounce-help"
            onInput={(e) => {
              setDebounce(e.currentTarget.value);
              setStatus('');
            }}
          />
          <button type="submit" disabled={!debounceValid || ms === settings.ui.debounceMs}>
            Save
          </button>
        </div>
        <p id="debounce-help" class={debounceValid ? 'muted' : 'error'}>
          From {DEBOUNCE_MIN_MS} to {DEBOUNCE_MAX_MS.toLocaleString('en-US')}. Shorter feels
          quicker; longer sends fewer checks. Default 800.
        </p>
      </form>

      <label class="check">
        <input
          type="checkbox"
          checked={settings.ui.showBadge}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            save(
              (current) => ({ ...current, ui: { ...current.ui, showBadge: on } }),
              on ? 'The Nib badge is shown.' : 'The Nib badge is hidden.',
            );
          }}
        />
        Show the Nib badge in text boxes
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={settings.ui.hideNativeSpellcheck}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            save(
              (current) => ({ ...current, ui: { ...current.ui, hideNativeSpellcheck: on } }),
              on
                ? `${BROWSER_NAME}'s spelling underlines are hidden where Nib checks as you type.`
                : `${BROWSER_NAME}'s spelling underlines are back.`,
            );
          }}
        />
        Hide {BROWSER_NAME}'s own spelling underlines while Nib checks a text box
      </label>
      <p class="result" role="status" aria-live="polite" data-testid="checking-result">
        {status}
      </p>
    </section>
  );
}
