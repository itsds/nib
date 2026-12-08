import { useEffect, useState } from 'preact/hooks';
import { parseUsd } from '../../core/cost';
import type { Settings } from '../../shared/settings';
import type { SettingsHandle } from './useSettings';

/**
 * Daily and monthly caps and the hard stop (tasks 4.1 and 4.5). Used by
 * first-run setup and by the Budget section. Amounts are US dollars; spend
 * is Nib's estimate from token counts (src/core/cost.ts).
 */

type Budget = Settings['budget'];

const LIMITS = { dailyUsd: 1_000, monthlyUsd: 10_000 } as const;

interface Draft {
  dailyUsd: string;
  monthlyUsd: string;
  hardStop: boolean;
}

function toDraft(budget: Budget): Draft {
  return {
    dailyUsd: String(budget.dailyUsd),
    monthlyUsd: String(budget.monthlyUsd),
    hardStop: budget.hardStop,
  };
}

export function BudgetFields({
  handle,
  submitLabel = 'Save budget',
  onSaved,
}: {
  handle: SettingsHandle;
  submitLabel?: string;
  onSaved?: () => void;
}) {
  const budget = handle.settings?.budget;
  const [draft, setDraft] = useState<Draft | null>(budget ? toDraft(budget) : null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (budget && draft === null) setDraft(toDraft(budget));
  }, [budget, draft]);

  if (!draft) return null;
  const daily = parseUsd(draft.dailyUsd, LIMITS.dailyUsd);
  const monthly = parseUsd(draft.monthlyUsd, LIMITS.monthlyUsd);
  const valid = typeof daily === 'number' && typeof monthly === 'number';

  async function save(event: Event) {
    event.preventDefault();
    if (typeof daily !== 'number' || typeof monthly !== 'number' || !draft) return;
    const next: Budget = { dailyUsd: daily, monthlyUsd: monthly, hardStop: draft.hardStop };
    const ok = await handle.update((current) => ({ ...current, budget: next }));
    setStatus(ok ? 'Budget saved.' : 'Not saved. Check the amounts.');
    if (ok) onSaved?.();
  }

  return (
    <form class="budget-form" onSubmit={(e) => void save(e)} noValidate>
      <div class="field-row">
        <div class="field">
          <label for="budget-daily">Daily cap ($)</label>
          <input
            id="budget-daily"
            class="money"
            inputMode="decimal"
            value={draft.dailyUsd}
            onInput={(e) => {
              setStatus('');
              setDraft({ ...draft, dailyUsd: e.currentTarget.value });
            }}
            aria-invalid={typeof daily === 'string' ? true : undefined}
            aria-describedby="budget-daily-error"
          />
          <p id="budget-daily-error" class="error" hidden={typeof daily === 'number'}>
            {typeof daily === 'string' ? daily : ''}
          </p>
        </div>
        <div class="field">
          <label for="budget-monthly">Monthly cap ($)</label>
          <input
            id="budget-monthly"
            class="money"
            inputMode="decimal"
            value={draft.monthlyUsd}
            onInput={(e) => {
              setStatus('');
              setDraft({ ...draft, monthlyUsd: e.currentTarget.value });
            }}
            aria-invalid={typeof monthly === 'string' ? true : undefined}
            aria-describedby="budget-monthly-error"
          />
          <p id="budget-monthly-error" class="error" hidden={typeof monthly === 'number'}>
            {typeof monthly === 'string' ? monthly : ''}
          </p>
        </div>
      </div>
      <label class="check">
        <input
          type="checkbox"
          checked={draft.hardStop}
          onChange={(e) => {
            setStatus('');
            setDraft({ ...draft, hardStop: e.currentTarget.checked });
          }}
        />
        Hard stop: at a cap, block rewrites too (otherwise Nib asks before going over)
      </label>
      <p class="muted">
        At either cap, live checks pause until the next day or month (your local time). Nib warns
        you at 80%. These are Nib's estimates: set a spend limit in the Anthropic Console as well.
      </p>
      <div class="row">
        <button type="submit" disabled={!valid}>
          {submitLabel}
        </button>
      </div>
      <p class="result" role="status" aria-live="polite" data-testid="budget-result">
        {status}
      </p>
    </form>
  );
}
