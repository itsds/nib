import { useEffect, useMemo, useState } from 'preact/hooks';
import { DEFAULT_MODELS } from '../../shared/constants';
import { type Settings, createSettingsStore, modelIdSchema } from '../../shared/settings';

type Models = Settings['models'];
type Field = keyof Models;

const LABELS: Record<Field, { label: string; help: string }> = {
  check: {
    label: 'Live check model',
    help: `Runs every time you pause typing. Default: ${DEFAULT_MODELS.check} (fast and cheap).`,
  },
  rewrite: {
    label: 'Rewrite model',
    help: `Runs when you ask for a rewrite. Default: ${DEFAULT_MODELS.rewrite} (best quality).`,
  },
};

function errorFor(value: string): string | null {
  return modelIdSchema.safeParse(value).success
    ? null
    : 'Use a model ID such as claude-haiku-5-5 (letters, digits, dots and dashes).';
}

export function ModelsSection() {
  const store = useMemo(() => createSettingsStore(), []);
  const [models, setModels] = useState<Models | null>(null);
  const [status, setStatus] = useState<string>('');

  useEffect(() => {
    void store.get().then((s) => setModels(s.models));
    return store.subscribe((next) => setModels(next.models));
  }, [store]);

  async function save(next: Models) {
    try {
      await store.update((s) => ({ ...s, models: next }));
      setStatus('Saved. Click Test above to check the new models.');
    } catch {
      setStatus('Not saved: check the model IDs.');
    }
  }

  if (!models) return null;
  const errors = { check: errorFor(models.check), rewrite: errorFor(models.rewrite) };
  const valid = !errors.check && !errors.rewrite;

  return (
    <section class="card" id="models" aria-labelledby="models-heading">
      <h2 id="models-heading">Models</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) void save({ check: models.check.trim(), rewrite: models.rewrite.trim() });
        }}
        noValidate
      >
        {(Object.keys(LABELS) as Field[]).map((field) => (
          <div class="field" key={field}>
            <label for={`model-${field}`}>{LABELS[field].label}</label>
            <input
              id={`model-${field}`}
              value={models[field]}
              onInput={(e) => {
                setStatus('');
                setModels({ ...models, [field]: e.currentTarget.value });
              }}
              spellcheck={false}
              autocomplete="off"
              aria-describedby={`model-${field}-help model-${field}-error`}
              aria-invalid={errors[field] ? true : undefined}
            />
            <p id={`model-${field}-help`} class="muted">
              {LABELS[field].help}
            </p>
            <p id={`model-${field}-error`} class="error" hidden={!errors[field]}>
              {errors[field]}
            </p>
          </div>
        ))}
        <div class="row">
          <button type="submit" disabled={!valid}>
            Save models
          </button>
          <button
            type="button"
            class="secondary"
            onClick={() => {
              const defaults = { check: DEFAULT_MODELS.check, rewrite: DEFAULT_MODELS.rewrite };
              setModels(defaults);
              void save(defaults);
            }}
          >
            Reset to defaults
          </button>
        </div>
        <p class="result" role="status" aria-live="polite" data-testid="models-result">
          {status}
        </p>
      </form>
    </section>
  );
}
