import { useRef, useState } from 'preact/hooks';
import { MAX_DICTIONARY_ENTRIES } from '../../shared/constants';
import {
  type AddResult,
  addWords,
  describeImport,
  plural,
  dictionaryFileText,
  normalizeWord,
  parseDictionaryFile,
  removeWord,
  searchDictionary,
} from '../../shared/dictionary';
import { downloadText, readTextFile } from './files';
import type { SettingsHandle } from './useSettings';

/**
 * The dictionary manager (docs/PLAN.md task 4.3): words and short phrases
 * Nib never flags. Add, remove, search, import a word list (one per line)
 * and export it. A change reaches every open tab at once (USR-03). A card's
 * "Add to dictionary" and the right-click menu add words here too.
 */

/** Words drawn at once; search to find the rest. */
const SHOWN = 300;
/** An imported word list larger than this is not a word list. */
const MAX_IMPORT_BYTES = 1_000_000;

export function DictionarySection({ handle }: { handle: SettingsHandle }) {
  const { settings } = handle;
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!settings) return null;
  const { dictionary } = settings;
  const found = searchDictionary(dictionary, query);
  const typed = normalizeWord(draft);

  async function add(event: Event): Promise<void> {
    event.preventDefault();
    if (!typed) return;
    let out: AddResult | null = null;
    const ok = await handle.update((current) => {
      out = addWords(current.dictionary, [typed]);
      return { ...current, dictionary: out.dictionary };
    });
    const result = out as AddResult | null;
    if (!ok || !result) {
      setStatus({ text: 'Not saved. Try again.', ok: false });
    } else if (result.added) {
      setStatus({ text: `Added “${typed}”.`, ok: true });
      setDraft('');
    } else if (result.full) {
      setStatus({
        text: `The dictionary is full (${plural(MAX_DICTIONARY_ENTRIES, 'entry', 'entries')}).`,
        ok: false,
      });
    } else {
      setStatus({ text: `“${typed}” is already in your dictionary.`, ok: true });
      setDraft('');
    }
  }

  async function remove(word: string): Promise<void> {
    const ok = await handle.update((current) => ({
      ...current,
      dictionary: removeWord(current.dictionary, word),
    }));
    setStatus(ok ? { text: `Removed “${word}”.`, ok: true } : { text: 'Not saved.', ok: false });
  }

  async function importFile(file: File): Promise<void> {
    if (file.size > MAX_IMPORT_BYTES) {
      setStatus({ text: 'That file is too large for a word list (over 1 MB).', ok: false });
      return;
    }
    const text = await readTextFile(file);
    let out: AddResult | null = null;
    const ok = await handle.update((current) => {
      out = addWords(current.dictionary, parseDictionaryFile(text));
      return { ...current, dictionary: out.dictionary };
    });
    const result = out as AddResult | null;
    setStatus(
      ok && result
        ? { text: describeImport(result), ok: result.added > 0 || result.existing > 0 }
        : { text: 'Not imported. Try again.', ok: false },
    );
  }

  return (
    <section class="card" id="dictionary" aria-labelledby="dictionary-heading">
      <h2 id="dictionary-heading">Dictionary</h2>
      <p class="muted">
        Names, brands and terms Nib should never flag, in any capitalisation.{' '}
        <span data-testid="dictionary-count">
          {plural(dictionary.length, 'entry', 'entries')} of{' '}
          {MAX_DICTIONARY_ENTRIES.toLocaleString('en-US')}.
        </span>
      </p>

      <form onSubmit={(e) => void add(e)} noValidate>
        <label for="dictionary-add">Add a word or short phrase</label>
        <div class="row">
          <input
            id="dictionary-add"
            value={draft}
            autocomplete="off"
            spellcheck={false}
            placeholder="Kubernetes"
            aria-describedby="dictionary-add-error"
            aria-invalid={draft.trim() !== '' && !typed ? true : undefined}
            onInput={(e) => {
              setDraft(e.currentTarget.value);
              setStatus(null);
            }}
          />
          <button type="submit" disabled={!typed}>
            Add word
          </button>
        </div>
        <p id="dictionary-add-error" class="error" hidden={draft.trim() === '' || typed !== null}>
          At most 64 characters.
        </p>
      </form>

      <label for="dictionary-search">Search</label>
      <div class="row">
        <input
          id="dictionary-search"
          type="search"
          value={query}
          autocomplete="off"
          spellcheck={false}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      </div>
      {dictionary.length === 0 ? (
        <p data-testid="dictionary-empty">Your dictionary is empty.</p>
      ) : found.length === 0 ? (
        <p>No entries match.</p>
      ) : (
        <ul class="list words" data-testid="dictionary-list">
          {found.slice(0, SHOWN).map((word) => (
            <li key={word}>
              <span>{word}</span>
              <button
                type="button"
                class="secondary danger"
                aria-label={`Remove ${word}`}
                onClick={() => void remove(word)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {found.length > SHOWN && (
        <p class="muted">
          Showing {SHOWN} of {found.length.toLocaleString('en-US')}. Search to find the others.
        </p>
      )}

      <div class="row">
        <button
          type="button"
          class="secondary"
          onClick={() => fileRef.current?.click()}
          aria-describedby="dictionary-file-help"
        >
          Import a word list…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,text/plain"
          hidden
          data-testid="dictionary-file"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void importFile(file);
          }}
        />
        <button
          type="button"
          class="secondary"
          disabled={dictionary.length === 0}
          onClick={() => downloadText('nib-dictionary.txt', dictionaryFileText(dictionary))}
        >
          Export
        </button>
      </div>
      <p id="dictionary-file-help" class="muted">
        A word list is a text file with one word or phrase per line. Importing adds to what you
        have.
      </p>
      <p
        class={status ? (status.ok ? 'result ok' : 'result problem') : 'result'}
        role="status"
        aria-live="polite"
        data-testid="dictionary-result"
      >
        {status?.text}
      </p>
    </section>
  );
}
