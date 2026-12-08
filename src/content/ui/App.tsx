import { Badge } from './Badge';
import { RewritePanel, type RewritePanelProps } from './RewritePanel';
import { Toast, type ToastState } from './Toast';

export interface AppState {
  /** `note` adds to the Badge's tooltip (FLD-19). */
  badge: { x: number; y: number; note?: string } | null;
  /** A new `key` remounts the panel (a fresh session). */
  panel: (RewritePanelProps & { key: number }) | null;
  toast: ToastState | null;
}

export function App({ state, onBadge }: { state: AppState; onBadge: () => void }) {
  const { badge, panel, toast } = state;
  return (
    <>
      {badge && !panel && <Badge {...badge} onOpen={onBadge} />}
      {panel && <RewritePanel {...panel} />}
      {toast && <Toast toast={toast} />}
    </>
  );
}
