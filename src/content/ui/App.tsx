import type { BadgeState } from '../live/badge-state';
import { Badge } from './Badge';
import { Card, type CardProps } from './Card';
import { RewritePanel, type RewritePanelProps } from './RewritePanel';
import { Toast, type ToastState } from './Toast';

export interface AppState {
  /** `note` adds to the Badge's tooltip (FLD-19). */
  badge: { x: number; y: number; note?: string; state?: BadgeState } | null;
  /** A new `key` remounts the panel (a fresh session). */
  panel: (RewritePanelProps & { key: number }) | null;
  toast: ToastState | null;
  /** The suggestion card (task 3.8). */
  card?: CardProps | null;
}

export function App({ state, onBadge }: { state: AppState; onBadge: () => void }) {
  const { badge, panel, toast, card } = state;
  return (
    <>
      {card && <Card key={card.id} {...card} />}
      {badge && !panel && <Badge {...badge} onOpen={onBadge} />}
      {panel && <RewritePanel {...panel} />}
      {toast && <Toast toast={toast} />}
    </>
  );
}
