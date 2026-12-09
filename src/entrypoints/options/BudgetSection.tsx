import { useEffect, useState } from 'preact/hooks';
import { type BudgetState, budgetState, formatUsd } from '../../core/cost';
import { type ResponseOf, sendRequest } from '../../shared/messages';
import { BudgetFields } from './BudgetFields';
import type { SettingsHandle } from './useSettings';

/**
 * Budget (docs/PLAN.md task 4.5): what Nib spent today and this month
 * against your caps, and the caps themselves. From 80% of a cap the
 * toolbar icon shows "$"; at a cap live checks pause, and a rewrite asks
 * first or, with the hard stop on, is blocked (NET-07).
 */

type Status = ResponseOf<'budget.status'>;

const STATE_TEXT: Record<BudgetState, string> = {
  ok: '',
  warn: 'Over 80%.',
  stop: 'Cap reached: live checks are paused.',
};

function Spend({
  label,
  spent,
  cap,
  testid,
}: {
  label: string;
  spent: number;
  cap: number;
  testid: string;
}) {
  const state = budgetState(spent, cap);
  return (
    <div class="spend" data-testid={testid} data-state={state}>
      <span>
        {label}: <strong>{formatUsd(spent)}</strong> of {formatUsd(cap)}
      </span>
      <meter
        min={0}
        max={Math.max(cap, 0.01)}
        low={cap * 0.8}
        high={cap}
        optimum={0}
        value={spent}
        aria-label={`${label}: ${formatUsd(spent)} of ${formatUsd(cap)}`}
      />
      {state !== 'ok' && (
        <span class={state === 'stop' ? 'problem' : 'warn'}>{STATE_TEXT[state]}</span>
      )}
    </div>
  );
}

export function BudgetSection({ handle }: { handle: SettingsHandle }) {
  const [status, setStatus] = useState<Status | null>(null);
  const budget = handle.settings?.budget;

  // Asked again whenever the caps change.
  useEffect(() => {
    let live = true;
    sendRequest({ type: 'budget.status' })
      .then((next) => {
        if (live) setStatus(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [budget?.dailyUsd, budget?.monthlyUsd]);

  if (!handle.settings) return null;
  return (
    <section class="card" id="budget" aria-labelledby="budget-heading">
      <h2 id="budget-heading">Budget</h2>
      {handle.settings.engine.check !== 'claude' && (
        <p class="muted" data-testid="budget-languagetool">
          LanguageTool checks run on your own server: they cost $0 and never count toward these
          caps. Rewrites
          {handle.settings.engine.check === 'hybrid'
            ? ' and Claude’s half of hybrid checks'
            : ''}{' '}
          do.
        </p>
      )}
      {status && (
        <div class="spends">
          <Spend
            label="Today"
            spent={status.spentTodayUsd}
            cap={status.capUsd}
            testid="budget-day"
          />
          <Spend
            label="This month"
            spent={status.spentMonthUsd}
            cap={status.monthlyCapUsd}
            testid="budget-month"
          />
        </div>
      )}
      <BudgetFields handle={handle} />
    </section>
  );
}
