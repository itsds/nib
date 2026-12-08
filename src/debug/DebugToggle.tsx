import { useEffect, useState } from 'preact/hooks';
import { readDebugOverlay, writeDebugOverlay } from './flag';

/**
 * The popup's switch for the developer debug overlay (docs/PLAN.md task
 * 2.12). Dev, debug and E2E builds only: the popup renders it behind
 * `import.meta.env.MODE !== 'production'`.
 */
export function DebugToggle() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    void readDebugOverlay().then(setOn);
  }, []);
  return (
    <section class="card row" data-testid="nib-popup-debug">
      <label>
        <input
          type="checkbox"
          checked={on === true}
          disabled={on === null}
          onChange={(event) => {
            const next = event.currentTarget.checked;
            setOn(next);
            void writeDebugOverlay(next);
          }}
        />{' '}
        Debug overlay (developer build): highlight the text Nib reads
      </label>
    </section>
  );
}
