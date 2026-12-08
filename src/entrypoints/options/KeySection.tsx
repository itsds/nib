import { useEffect, useRef, useState } from 'preact/hooks';
import { CONSOLE_URL } from '../../shared/constants';
import { ERROR_INFO, NibError, type ErrorCode } from '../../shared/errors';
import {
  type KeyState,
  type KeyTestResult,
  apiKeySchema,
  sendRequest,
} from '../../shared/messages';

/**
 * The API key never comes back from the background. This page only learns
 * whether a key is saved and whether it worked (PRV-03). What you type stays
 * in this page's memory until it is saved, then the field is cleared.
 */

type Outcome =
  | { kind: 'test'; result: KeyTestResult }
  | { kind: 'saved' }
  | { kind: 'removed' }
  | { kind: 'error'; code: ErrorCode };

const STATE_TEXT: Record<KeyState, string> = {
  missing: 'No key saved yet. Add your API key to start using Nib.',
  unknown: 'A key is saved. Click Test to check that it works.',
  valid: 'A working key is saved.',
  invalid: 'The saved key was rejected. Paste a new key and click Test.',
};

function codeOf(error: unknown): ErrorCode {
  return error instanceof NibError ? error.code : 'UNKNOWN';
}

function Hint({ code }: { code: ErrorCode }) {
  const action = ERROR_INFO[code].action;
  if (action === 'fix-key' || action === 'open-console') {
    return (
      <>
        {' '}
        <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer">
          Open the Anthropic Console
        </a>
        .
      </>
    );
  }
  if (action === 'fix-model') {
    return (
      <>
        {' '}
        <a href="#models">Check the model names below</a>.
      </>
    );
  }
  return null;
}

function OutcomeText({ outcome }: { outcome: Outcome }) {
  switch (outcome.kind) {
    case 'saved':
      return <>Key saved. Click Test to check it.</>;
    case 'removed':
      return <>Key removed.</>;
    case 'error':
      return (
        <>
          {ERROR_INFO[outcome.code].message}
          <Hint code={outcome.code} />
        </>
      );
    case 'test': {
      const { result } = outcome;
      if (result.ok) {
        return <>✓ Your key works{result.saved ? ' and is saved' : ''}.</>;
      }
      const prefix =
        result.field === 'check'
          ? 'Check model: '
          : result.field === 'rewrite'
            ? 'Rewrite model: '
            : '';
      return (
        <>
          {result.saved ? 'Your key works and is saved. ' : ''}
          {prefix}
          {ERROR_INFO[result.code].message}
          <Hint code={result.code} />
        </>
      );
    }
  }
}

function outcomeIsOk(outcome: Outcome): boolean {
  if (outcome.kind === 'error') return false;
  if (outcome.kind === 'test') return outcome.result.ok;
  return true;
}

/** `embedded`: inside first-run setup, without its own card and heading. */
export function KeySection({ embedded = false }: { embedded?: boolean } = {}) {
  const [state, setState] = useState<KeyState | null>(null);
  const [draft, setDraft] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState<'test' | 'save' | 'remove' | null>(null);
  const [formatError, setFormatError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function refresh(): Promise<void> {
    try {
      setState((await sendRequest({ type: 'key.status' })).state);
    } catch (error) {
      setOutcome({ kind: 'error', code: codeOf(error) });
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  /** The typed key, or null when the field is empty. Sets a format error and returns false when invalid. */
  function typedKey(): string | null | false {
    const text = draft.trim();
    if (!text) return null;
    const parsed = apiKeySchema.safeParse(text);
    if (!parsed.success) {
      setFormatError(parsed.error.issues[0]?.message ?? 'That key looks wrong.');
      inputRef.current?.focus();
      return false;
    }
    return parsed.data;
  }

  async function run(kind: 'test' | 'save' | 'remove', action: () => Promise<Outcome>) {
    setBusy(kind);
    setOutcome(null);
    setFormatError(null);
    try {
      setOutcome(await action());
    } catch (error) {
      setOutcome({ kind: 'error', code: codeOf(error) });
    } finally {
      setBusy(null);
      await refresh();
    }
  }

  function onTest(event: Event) {
    event.preventDefault();
    const apiKey = typedKey();
    if (apiKey === false) return;
    void run('test', async () => {
      const result = await sendRequest(
        apiKey ? { type: 'key.test', apiKey } : { type: 'key.test' },
      );
      if (result.saved) setDraft('');
      if (!result.ok && result.code === 'NO_KEY') inputRef.current?.focus();
      return { kind: 'test', result };
    });
  }

  function onSaveWithoutTest() {
    const apiKey = typedKey();
    if (!apiKey) return;
    void run('save', async () => {
      await sendRequest({ type: 'key.set', apiKey });
      setDraft('');
      return { kind: 'saved' };
    });
  }

  function onRemove() {
    void run('remove', async () => {
      await sendRequest({ type: 'key.clear' });
      return { kind: 'removed' };
    });
  }

  const hasDraft = draft.trim().length > 0;
  // One set of props for both types: Preact keeps the same element, so focus and caret stay.
  const keyInputProps = {
    ref: inputRef,
    id: 'api-key',
    name: 'api-key',
    value: draft,
    onInput: (e: Event) => {
      setDraft((e.currentTarget as HTMLInputElement).value);
      setFormatError(null);
    },
    placeholder: state && state !== 'missing' ? 'Paste a new key to replace it' : 'sk-ant-…',
    autocomplete: 'off',
    spellcheck: false,
    autoCapitalize: 'off',
    'aria-describedby': 'api-key-help api-key-error',
    'aria-invalid': formatError !== null,
  } as const;

  const body = (
    <>
      <p class="state" data-testid="key-state" data-state={state ?? 'loading'}>
        {state ? STATE_TEXT[state] : 'Checking…'}
      </p>

      <form class="key-form" onSubmit={onTest} noValidate>
        <label for="api-key">API key</label>
        <div class="row">
          {visible ? (
            <input type="text" {...keyInputProps} />
          ) : (
            <input type="password" {...keyInputProps} />
          )}
          <button
            type="button"
            class="secondary"
            aria-pressed={visible}
            aria-controls="api-key"
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? 'Hide' : 'Show'}
          </button>
        </div>
        <p id="api-key-error" class="error" hidden={!formatError}>
          {formatError}
        </p>
        <div class="row">
          <button type="submit" disabled={busy !== null}>
            {busy === 'test' ? 'Testing…' : 'Test'}
          </button>
          {hasDraft && (
            <button
              type="button"
              class="secondary"
              disabled={busy !== null}
              onClick={onSaveWithoutTest}
            >
              Save without testing
            </button>
          )}
          {state && state !== 'missing' && (
            <button
              type="button"
              class="secondary danger"
              disabled={busy !== null}
              onClick={onRemove}
            >
              Remove saved key
            </button>
          )}
        </div>
      </form>

      <p
        class={outcome ? (outcomeIsOk(outcome) ? 'result ok' : 'result problem') : 'result'}
        role="status"
        aria-live="polite"
        data-testid="key-result"
        data-result={outcome ? (outcomeIsOk(outcome) ? 'ok' : 'problem') : 'none'}
      >
        {outcome && <OutcomeText outcome={outcome} />}
      </p>

      <p id="api-key-help" class="muted">
        Create a key in the{' '}
        <a href={CONSOLE_URL} target="_blank" rel="noopener noreferrer">
          Anthropic Console
        </a>{' '}
        under API keys. Test sends one tiny request and saves the key if it works. Nib keeps the key
        in this browser profile and sends it only to api.anthropic.com. Set a monthly spend limit in
        the Console as a safety net.
      </p>
    </>
  );

  if (embedded) return <div class="key-step">{body}</div>;
  return (
    <section class="card" id="key" aria-labelledby="key-heading">
      <h2 id="key-heading">Anthropic API key</h2>
      {body}
    </section>
  );
}
