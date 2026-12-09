import { useEffect, useState } from 'preact/hooks';
import { formatUsd, localMonth } from '../../core/cost';
import { LANGUAGETOOL_MODEL } from '../../shared/engine-settings';
import { sendRequest } from '../../shared/messages';
import { OTHER_MODELS, type PeriodStats, type UsageStore, monthTotal } from '../../shared/usage';

/**
 * The usage dashboard (docs/PLAN.md task 4.6): per month, per day and per
 * model, the tokens, the estimated cost and the requests, with how many
 * suggestions you accepted and dismissed. Numbers only: Nib never keeps
 * your text (PRV-04). Days are kept for this month and the last; older
 * months are kept as totals (EXT-11).
 */

const numbers = new Intl.NumberFormat('en-US');
const n = (value: number) => numbers.format(value);

/** "2026-12" → "December 2026". */
export function monthName(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return new Date(year, number - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

/** "2026-12-07" → "Mon, Dec 7". */
function dayName(day: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, date).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** Every month with usage, newest first, and this month even when empty. */
export function monthsOf(usage: UsageStore, thisMonth: string): string[] {
  const months = new Set([thisMonth, ...Object.keys(usage.months)]);
  for (const day of Object.keys(usage.days)) months.add(day.slice(0, 7));
  return [...months].sort().reverse();
}

function Summary({ total }: { total: PeriodStats }) {
  const items: [string, string][] = [
    ['Estimated cost', formatUsd(total.usd)],
    ['Checks', n(total.checks)],
    ['Rewrites', n(total.rewrites)],
    ['API calls', n(total.requests)],
    ['Tokens in', n(total.inTokens)],
    ['Tokens out', n(total.outTokens)],
    ['Suggestions accepted', n(total.accepted)],
    ['Suggestions dismissed', n(total.dismissed)],
  ];
  return (
    <dl class="stats" data-testid="usage-summary">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How the dashboard names a "model": LanguageTool is your own server, at $0 (LTE-17). */
export function modelLabel(model: string): string {
  if (model === OTHER_MODELS) return 'Other models';
  if (model === LANGUAGETOOL_MODEL) return 'LanguageTool (your server, free)';
  return model;
}

function ModelTable({ total }: { total: PeriodStats }) {
  const models = Object.entries(total.models).sort(([, a], [, b]) => b.usd - a.usd);
  if (models.length === 0) return null;
  return (
    <table data-testid="usage-models">
      <caption>By model</caption>
      <thead>
        <tr>
          <th scope="col">Model</th>
          <th scope="col" class="num">
            API calls
          </th>
          <th scope="col" class="num">
            Tokens in
          </th>
          <th scope="col" class="num">
            Tokens out
          </th>
          <th scope="col" class="num">
            Estimated cost
          </th>
        </tr>
      </thead>
      <tbody>
        {models.map(([model, stats]) => (
          <tr key={model}>
            <th scope="row">{modelLabel(model)}</th>
            <td class="num">{n(stats.requests)}</td>
            <td class="num">{n(stats.inTokens)}</td>
            <td class="num">{n(stats.outTokens)}</td>
            <td class="num">{formatUsd(stats.usd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DayTable({ days }: { days: [string, PeriodStats][] }) {
  return (
    <table data-testid="usage-days">
      <caption>By day</caption>
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col" class="num">
            Checks
          </th>
          <th scope="col" class="num">
            Rewrites
          </th>
          <th scope="col" class="num">
            Tokens in
          </th>
          <th scope="col" class="num">
            Tokens out
          </th>
          <th scope="col" class="num">
            Estimated cost
          </th>
          <th scope="col" class="num">
            Accepted
          </th>
          <th scope="col" class="num">
            Dismissed
          </th>
        </tr>
      </thead>
      <tbody>
        {days.map(([day, stats]) => (
          <tr key={day} data-day={day}>
            <th scope="row">{dayName(day)}</th>
            <td class="num">{n(stats.checks)}</td>
            <td class="num">{n(stats.rewrites)}</td>
            <td class="num">{n(stats.inTokens)}</td>
            <td class="num">{n(stats.outTokens)}</td>
            <td class="num">{formatUsd(stats.usd)}</td>
            <td class="num">{n(stats.accepted)}</td>
            <td class="num">{n(stats.dismissed)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function UsageSection() {
  const [usage, setUsage] = useState<UsageStore | null>(null);
  const [failed, setFailed] = useState(false);
  // The month when the page opened.
  const [thisMonth] = useState(() => localMonth(Date.now()));
  const [month, setMonth] = useState(thisMonth);

  async function load(): Promise<void> {
    try {
      setUsage(await sendRequest({ type: 'usage.get' }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const months = usage ? monthsOf(usage, thisMonth) : [thisMonth];
  const total = usage ? monthTotal(usage, month) : null;
  const days = usage
    ? Object.entries(usage.days)
        .filter(([day]) => day.startsWith(month))
        .sort(([a], [b]) => b.localeCompare(a))
    : [];

  return (
    <section class="card" id="usage" aria-labelledby="usage-heading">
      <h2 id="usage-heading">Usage</h2>
      <p class="muted">
        Costs are Nib's estimates from the token counts Claude reports and the price list in Nib.
        Your bill is in the Anthropic Console. Checks by your LanguageTool server cost $0. Nib keeps
        numbers only, never your text.
      </p>
      <div class="row">
        <label for="usage-month">Month</label>
        <select id="usage-month" value={month} onChange={(e) => setMonth(e.currentTarget.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
        </select>
        <button type="button" class="secondary" onClick={() => void load()}>
          Refresh
        </button>
      </div>
      {failed && <p class="result problem">Couldn't read the usage. Try Refresh.</p>}
      {total && (
        <>
          <Summary total={total} />
          {total.requests === 0 && total.accepted === 0 && total.dismissed === 0 ? (
            <p data-testid="usage-empty">No usage in {monthName(month)}.</p>
          ) : (
            <>
              <ModelTable total={total} />
              {days.length > 0 ? (
                <DayTable days={days} />
              ) : (
                <p class="muted">Nib keeps day-by-day detail for this month and the last.</p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
