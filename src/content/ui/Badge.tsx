import { type BadgeState, badgeGlyph, badgeLabel } from '../live/badge-state';
import { colorOf } from '../live/style';

/**
 * The Nib Badge at the corner of the focused field (tasks 1.5 and 3.9). It
 * shows the number of suggestions or the state of live checking, and opens
 * the panel with the suggestions, Fix all and the rewrite tools.
 */
export interface BadgeProps {
  x: number;
  y: number;
  /** Said after the usual tooltip: why live checking is off here (FLD-19). */
  note?: string;
  state?: BadgeState;
  onOpen: () => void;
}

export const BADGE_SIZE = 22;

const HOTKEY = 'Rewrite with Nib (Ctrl+Shift+Space)';

export function Badge({ x, y, note, state = { kind: 'idle' }, onOpen }: BadgeProps) {
  const label = state.kind === 'idle' ? null : badgeLabel(state);
  const title = [label, HOTKEY, note].filter(Boolean).join('. ');
  const glyph = badgeGlyph(state);
  return (
    <button
      type="button"
      class="badge"
      data-testid="nib-badge"
      data-state={state.kind}
      aria-label={label ? `Nib: ${label}` : 'Rewrite with Nib'}
      title={title}
      style={{
        left: `${x}px`,
        top: `${y}px`,
        width: `${BADGE_SIZE}px`,
        height: `${BADGE_SIZE}px`,
        ...(state.kind === 'issues' ? { background: colorOf(state.color, 'light') } : {}),
        ...(glyph.length > 2 ? { fontSize: '9px' } : {}),
      }}
      // Keep focus and the selection in the field: the panel needs both.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        if (e.isTrusted) onOpen();
      }}
    >
      {glyph}
    </button>
  );
}
