/** The Nib Badge at the corner of the focused field (task 1.5). It opens the panel. */
export interface BadgeProps {
  x: number;
  y: number;
  onOpen: () => void;
}

export const BADGE_SIZE = 22;

export function Badge({ x, y, onOpen }: BadgeProps) {
  return (
    <button
      type="button"
      class="badge"
      data-testid="nib-badge"
      aria-label="Rewrite with Nib"
      title="Rewrite with Nib (Ctrl+Shift+Space)"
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
