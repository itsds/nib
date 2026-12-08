export interface ToastState {
  id: number;
  text: string;
  ok: boolean;
}

/** A short message at the bottom of the window (e.g. "Press Ctrl+V to paste", APL-03). */
export function Toast({ toast }: { toast: ToastState }) {
  return (
    <div
      class={toast.ok ? 'toast ok' : 'toast problem'}
      role="status"
      aria-live="polite"
      data-testid="nib-toast"
    >
      {toast.text}
    </div>
  );
}
