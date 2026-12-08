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

type Effort = Settings['effort'];

const EFFORT_TEXT = {
  low: 'Low: fastest and cheapest',
  medium: 'Medium',
  high: 'High: most careful, slower',
} as const;

/** How hard each model thinks (task 4.4). Defaults: low for checks, medium for rewrites (D-06). */
function EffortFields({ effort, onChange }: { effort: Effort; onChange: (next: Effort) => void }) {
  return (
    <div class="field-row">
      <div class="field">
        <label for="effort-check">Live check effort</label>
        <select
          id="effort-check"
          value={effort.check}
          onChange={(e) => onChange({ ...effort, check: e.currentTarget.value as Effort['check'] })}
        >
          <option value="low">{EFFORT_TEXT.low} (default)</option>
          <option value="medium">{EFFORT_TEXT.medium}</option>
        </select>
      </div>
      <div class="field">
        <label for="effort-rewrite">Rewrite effort</label>
        <select
          id="effort-rewrite"
          value={effort.rewrite}
          onChange={(e) =>
            onChange({ ...effort, rewrite: e.currentTarget.value as Effort['rewrite'] })
          }
        >
          <option value="low">{EFFORT_TEXT.low}</option>
          <option value="medium">{EFFORT_TEXT.medium} (default)</option>
          <option value="high">{EFFORT_TEXT.high}</option>
        </select>
        <p class="muted">"Fix only" rewrites always use low.</p>
      </div>
    </div>
  );
}

export function ModelsSection() {
  const store = useMemo(() => createSettingsStore(), []);
  const [models, setModels] = useState<Models | null>(null);
  const [effort, setEffort] = useState<Effort | null>(null);
  const [status, setStatus] = useState<string>('');

  useEffect(() => {
    void store.get().then((s) => {
      setModels(s.models);
      setEffort(s.effort);
    });
    return store.subscribe((next, previous) => {
      // Keep what you are typing unless the models themselves changed elsewhere.
      if (!previous || JSON.stringify(previous.models) !== JSON.stringify(next.models)) {
        setModels(next.models);
      }
      setEffort(next.effort);
    });
  }, [store]);

  async function saveEffort(next: Effort) {
    setEffort(next);
    try {
      await store.update((s) => ({ ...s, effort: next }));
      setStatus('Effort saved.');
    } catch {
      setStatus('Not saved. Try again.');
    }
  }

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
        {effort && <EffortFields effort={effort} onChange={(next) => void saveEffort(next)} />}
        <p class="result" role="status" aria-live="polite" data-testid="models-result">
          {status}
        </p>
      </form>
    </section>
  );
}
