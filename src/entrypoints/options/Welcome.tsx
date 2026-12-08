import { useState } from 'preact/hooks';
import { browser } from 'wxt/browser';
import { PRACTICE_PAGE } from '../../shared/sites';
import { BudgetFields } from './BudgetFields';
import { KeySection } from './KeySection';
import { PresetPicker } from './PresetPicker';
import type { SettingsHandle } from './useSettings';

/**
 * First-run setup (docs/PLAN.md task 4.1): key → test → choose sites →
 * budget → the practice page. Chrome opens it on install
 * (`options.html#welcome`, NET-01). Every step can be skipped, and setup can
 * be run again from the options page.
 */

export const STEPS = ['key', 'sites', 'budget', 'done'] as const;
type Step = (typeof STEPS)[number];

const TITLES: Record<Step, string> = {
  key: 'Step 1 of 4: your API key',
  sites: 'Step 2 of 4: where Nib checks as you type',
  budget: 'Step 3 of 4: your budget',
  done: "Step 4 of 4: you're set",
};

export function Welcome({ handle, onExit }: { handle: SettingsHandle; onExit: () => void }) {
  const [step, setStep] = useState<Step>('key');
  const { settings } = handle;

  async function finish(): Promise<void> {
    await handle.update((current) => ({ ...current, onboarded: true }));
  }

  function go(next: Step): void {
    setStep(next);
    if (next === 'done') void finish();
  }

  async function skip(): Promise<void> {
    await finish();
    onExit();
  }

  return (
    <section class="card welcome" aria-labelledby="welcome-heading" data-testid="welcome">
      <h2 id="welcome-heading">Welcome to Nib</h2>
      <p class="muted">
        A few steps and you're ready. You can change all of this later in Options.
      </p>
      <h3 data-testid="welcome-step" data-step={step}>
        {TITLES[step]}
      </h3>

      {step === 'key' && (
        <>
          <KeySection embedded />
          <div class="row">
            <button type="button" onClick={() => go('sites')}>
              Next
            </button>
          </div>
        </>
      )}

      {step === 'sites' && settings && (
        <PresetPicker settings={settings} submitLabel="Next" onDone={() => go('budget')} />
      )}

      {step === 'budget' && (
        <BudgetFields handle={handle} submitLabel="Next" onSaved={() => go('done')} />
      )}

      {step === 'done' && (
        <>
          <p>
            Try Nib on the practice page: it has boxes full of mistakes. Pause after typing to see
            the underlines, or press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd> to rewrite.
          </p>
          <div class="row">
            <button
              type="button"
              onClick={() =>
                void browser.tabs.create({ url: browser.runtime.getURL(`/${PRACTICE_PAGE}`) })
              }
            >
              Open the practice page
            </button>
            <button type="button" class="secondary" onClick={onExit}>
              See all settings
            </button>
          </div>
        </>
      )}

      {step !== 'done' && (
        <div class="row welcome-nav">
          {step !== 'key' && (
            <button
              type="button"
              class="link"
              onClick={() => setStep(STEPS[STEPS.indexOf(step) - 1] ?? 'key')}
            >
              Back
            </button>
          )}
          <button type="button" class="link" onClick={() => void skip()}>
            Skip setup
          </button>
        </div>
      )}
    </section>
  );
}
