import { Badge } from './Badge';
import { RewritePanel, type RewritePanelProps } from './RewritePanel';
import { Toast, type ToastState } from './Toast';

export interface AppState {
  badge: { x: number; y: number } | null;
  /** A new `key` remounts the panel (a fresh session). */
  panel: (RewritePanelProps & { key: number }) | null;
  toast: ToastState | null;
}

export function App({ state, onBadge }: { state: AppState; onBadge: () => void }) {
  const { badge, panel, toast } = state;
  return (
    <>
      {badge && !panel && <Badge x={badge.x} y={badge.y} onOpen={onBadge} />}
      {panel && <RewritePanel {...panel} />}
      {toast && <Toast toast={toast} />}
    </>
  );
}
