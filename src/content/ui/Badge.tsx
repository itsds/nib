/** The Nib Badge at the corner of the focused field (task 1.5). It opens the panel. */
export interface BadgeProps {
  x: number;
  y: number;
  /** Said after the usual tooltip: why live checking is off here (FLD-19). */
  note?: string;
  onOpen: () => void;
}

export const BADGE_SIZE = 22;

const TITLE = 'Rewrite with Nib (Ctrl+Shift+Space)';

export function Badge({ x, y, note, onOpen }: BadgeProps) {
  return (
    <button
      type="button"
      class="badge"
      data-testid="nib-badge"
      aria-label="Rewrite with Nib"
      title={note ? `${TITLE}. ${note}` : TITLE}
      style={{ left: `${x}px`, top: `${y}px`, width: `${BADGE_SIZE}px`, height: `${BADGE_SIZE}px` }}
      // Keep focus and the selection in the field: the panel needs both.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        if (e.isTrusted) onOpen();
      }}
    >
      N
    </button>
  );
}
