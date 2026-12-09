import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Category } from '../../shared/settings';
import { type Box, type Size, placeCard } from '../live/geometry';
import { type Kind, type Tone, colorOf } from '../live/style';
import { trusted } from './events';

/**
 * The suggestion card (docs/PLAN.md section 3.3, step 9; task 3.8): the
 * fixes, the reason and the actions Dismiss, Add to dictionary and Turn off
 * this type. Model output is shown as text only (PLAN 3.10, rule 5).
 *
 * A card opened by hovering or clicking never takes focus, so Enter still
 * sends in a chat app (OVL-16): pressing a button doesn't move focus out of
 * the editor. A card opened with the `next-issue` command takes focus: Tab
 * cycles through its buttons, Enter applies the focused one, and Esc returns
 * focus and the caret to the editor (OVL-15).
 */

export const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  spelling: 'Spelling',
  grammar: 'Grammar',
  punctuation: 'Punctuation',
  word_choice: 'Word choice',
  clarity: 'Clarity',
  tone: 'Tone',
};

/** One card shows at a time, in Nib's own Shadow DOM: a fixed id can't clash. */
const REASON_ID = 'nib-card-reason';

/** At most this many fixes are offered; the first is the main one. */
export const MAX_FIXES = 3;

export interface CardIssue {
  original: string;
  replacements: readonly string[];
  explanation: string;
  category: Category;
  kind: Kind;
}

export interface CardActions {
  accept: (choice: number) => void;
  dismiss: () => void;
  /** Offered for spelling only: the word is right, Nib should learn it. */
  addToDictionary?: () => void;
  turnOff: () => void;
  /** Esc: `restore` puts focus and the caret back in the editor. */
  close: (restore: boolean) => void;
  /** The pointer entered or left the card (hover cards stay open over it). */
  enter: () => void;
  leave: () => void;
}

export interface CardProps {
  /** A new id remounts the card: a new size is measured. */
  id: string;
  issue: CardIssue;
  /** The underlined word's line, in client coordinates. */
  anchor: Box;
  viewport: Size;
  /** The field's background: the card follows the site's theme (OVL-10). */
  tone: Tone;
  /** Opened from the keyboard: it takes focus. */
  focused: boolean;
  actions: CardActions;
}

/** What a fix button says: an empty fix removes the words. */
function fixLabel(fix: string): string {
  return fix === '' ? 'Remove' : fix;
}

export function Card({ id, issue, anchor, viewport, tone, focused, actions }: CardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  const label = CATEGORY_LABELS[issue.category];
  const fixes = issue.replacements.slice(0, MAX_FIXES);

  // Measured once, before it shows: the card is drawn hidden first.
  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect) setSize({ width: rect.width, height: rect.height });
  }, [id]);

  // A focused card takes focus once it is placed: a hidden element can't.
  const placed = size !== null;
  useEffect(() => {
    if (!focused || !placed) return;
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, [id, focused, placed]);

  const spot = size ? placeCard(anchor, size, viewport) : null;

  function onKeyDown(event: KeyboardEvent) {
    // Keys pressed in the card never reach the site's shortcuts.
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      actions.close(true);
      return;
    }
    if (event.key !== 'Tab') return;
    // Tab cycles inside the card (OVL-15).
    const buttons = [...(ref.current?.querySelectorAll('button') ?? [])];
    if (!buttons.length) return;
    event.preventDefault();
    const active = (ref.current?.getRootNode() as ShadowRoot | Document).activeElement;
    const at = buttons.findIndex((button) => button === active);
    const step = event.shiftKey ? -1 : 1;
    const next = buttons[(at + step + buttons.length) % buttons.length];
    next?.focus({ preventScroll: true });
  }

  // Hover cards keep their buttons out of the page's Tab order.
  const tabIndex = focused ? 0 : -1;

  return (
    <div
      ref={ref}
      class="suggestion"
      role="dialog"
      aria-label={`${label} suggestion`}
      // A screen reader reads the reason with the card's name (task 5.4).
      aria-describedby={issue.explanation ? REASON_ID : undefined}
      data-testid="nib-card"
      data-kind={issue.kind}
      data-tone={tone}
      data-focused={focused ? 'true' : 'false'}
      data-side={spot?.side}
      style={
        spot
          ? { left: `${spot.left}px`, top: `${spot.top}px` }
          : { left: '0px', top: '0px', visibility: 'hidden' }
      }
      // Pressing a button never moves focus out of the editor (OVL-16).
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={actions.enter}
      onMouseLeave={actions.leave}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => event.stopPropagation()}
      onKeyPress={(event) => event.stopPropagation()}
    >
      <div class="suggestion-head">
        <span
          class="suggestion-dot"
          aria-hidden="true"
          style={{ background: colorOf(issue.kind, tone) }}
        />
        <span class="suggestion-category">{label}</span>
      </div>
      <div class="suggestion-fixes">
        {fixes.map((fix, index) => (
          <button
            key={`${index}:${fix}`}
            type="button"
            class={index === 0 ? 'fix primary' : 'fix secondary'}
            tabIndex={tabIndex}
            title="Accept"
            aria-label={
              fix === ''
                ? `Remove “${issue.original}”`
                : `Replace “${issue.original}” with “${fix}”`
            }
            data-testid="nib-card-fix"
            onClick={trusted(() => actions.accept(index))}
          >
            {fixLabel(fix)}
          </button>
        ))}
      </div>
      {issue.explanation && (
        <p id={REASON_ID} class="suggestion-reason">
          {issue.explanation}
        </p>
      )}
      <div class="suggestion-actions">
        <button
          type="button"
          class="action"
          tabIndex={tabIndex}
          data-testid="nib-card-dismiss"
          onClick={trusted(actions.dismiss)}
        >
          Dismiss
        </button>
        {actions.addToDictionary && (
          <button
            type="button"
            class="action"
            tabIndex={tabIndex}
            data-testid="nib-card-dictionary"
            onClick={trusted(actions.addToDictionary)}
          >
            Add to dictionary
          </button>
        )}
        <button
          type="button"
          class="action"
          tabIndex={tabIndex}
          data-testid="nib-card-off"
          onClick={trusted(actions.turnOff)}
        >
          Turn off {label.toLowerCase()}
        </button>
      </div>
    </div>
  );
}
