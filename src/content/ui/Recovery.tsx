import { CONSOLE_URL, type OptionsSection } from '../../shared/constants';
import { ERROR_INFO, type ErrorCode } from '../../shared/errors';
import { trusted } from './events';

/**
 * The way out of an error (docs/PLAN.md task 5.5): each code's recovery
 * action in `ERROR_INFO` becomes a button or a link. Options opens at the
 * setting that fixes it; Retry is offered where trying again can help.
 */

export type RecoveryCode = ErrorCode | 'CONNECTION_LOST';

export type RecoveryStep =
  | { kind: 'options'; section: OptionsSection; label: string }
  | { kind: 'console'; label: string }
  | { kind: 'retry'; label: string }
  | { kind: 'override'; label: string };

export interface RecoveryContext {
  /** A rewrite can be run again; live checks try again on their own at the next pause. */
  canRetry: boolean;
  /** BUDGET_EXCEEDED with the hard stop off: one rewrite may go over the cap (NET-07). */
  canOverride: boolean;
}

const RETRY: RecoveryStep = { kind: 'retry', label: 'Retry' };

export function recoveryFor(code: RecoveryCode, context: RecoveryContext): RecoveryStep[] {
  const retry = context.canRetry ? [RETRY] : [];
  if (code === 'CONNECTION_LOST') return retry;
  switch (ERROR_INFO[code].action) {
    case 'add-key':
      return [{ kind: 'options', section: 'key', label: 'Add your key' }, ...retry];
    case 'fix-key':
      return [{ kind: 'options', section: 'key', label: 'Check your key' }, ...retry];
    case 'fix-model':
      return [{ kind: 'options', section: 'models', label: 'Check models' }, ...retry];
    case 'open-console':
      return [{ kind: 'console', label: 'Open Anthropic Console' }, ...retry];
    case 'raise-budget':
      return [
        { kind: 'options', section: 'budget', label: 'Budget settings' },
        // After raising the cap in Options.
        ...retry,
        ...(context.canRetry && context.canOverride
          ? [{ kind: 'override', label: 'Rewrite anyway' } as const]
          : []),
      ];
    case 'fix-languagetool':
      return [{ kind: 'options', section: 'engine', label: 'Checking engine' }, ...retry];
    case 'check-connection':
    case 'retry':
    case 'wait':
      return retry;
    // select-less: the same text would fail again; the message says to select a smaller part.
    // use-scratchpad: pages Nib can't work on have no panel; the popup offers the Scratchpad.
    case 'select-less':
    case 'use-scratchpad':
    case 'none':
      return [];
  }
}

export interface RecoveryProps extends RecoveryContext {
  code: RecoveryCode;
  openOptions: (section: OptionsSection) => void;
  retry?: () => void;
  override?: () => void;
}

export function Recovery({ code, openOptions, retry, override, ...context }: RecoveryProps) {
  const steps = recoveryFor(code, context);
  if (steps.length === 0) return null;
  return (
    <div class="row" data-testid="nib-recovery">
      {steps.map((step, index) => {
        const secondary = index > 0 ? 'secondary' : undefined;
        switch (step.kind) {
          case 'options':
            return (
              <button
                key={step.kind}
                type="button"
                class={secondary}
                data-section={step.section}
                onClick={trusted(() => openOptions(step.section))}
              >
                {step.label}
              </button>
            );
          case 'console':
            return (
              <a
                key={step.kind}
                class={`button-link ${secondary ?? ''}`.trim()}
                href={CONSOLE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                {step.label}
              </a>
            );
          case 'retry':
            return (
              <button
                key={step.kind}
                type="button"
                class={secondary}
                onClick={trusted(() => retry?.())}
              >
                {step.label}
              </button>
            );
          case 'override':
            return (
              <button
                key={step.kind}
                type="button"
                class={secondary}
                onClick={trusted(() => override?.())}
              >
                {step.label}
              </button>
            );
        }
      })}
    </div>
  );
}
