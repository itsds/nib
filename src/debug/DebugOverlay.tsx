import type { DebugView } from './view';

/**
 * The developer debug overlay (docs/PLAN.md task 2.12): a tinted box over
 * each extracted paragraph and a panel with the model text next to the
 * field. Inline styles only, so no CSS for it ships in any build. Text is
 * rendered as text, never as HTML. Dev, debug and E2E builds only.
 */

const HUES = [210, 140, 30, 280, 0, 180];
const FONT = '12px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const tint = (index: number, alpha: number) =>
  `hsla(${HUES[index % HUES.length] ?? 210}, 85%, 50%, ${alpha})`;

export function DebugOverlay({ view }: { view: DebugView }) {
  const { panel } = view;
  return (
    <div data-testid="nib-debug-overlay">
      {view.paragraphs.flatMap((p) =>
        p.boxes.map((b, i) => (
          <div
            key={`${p.index}-${i}`}
            data-testid="nib-debug-box"
            data-paragraph={p.index}
            style={{
              position: 'fixed',
              left: `${b.left}px`,
              top: `${b.top}px`,
              width: `${b.width}px`,
              height: `${b.height}px`,
              background: tint(p.index, 0.15),
              outline: `1px solid ${tint(p.index, 0.8)}`,
              pointerEvents: 'none',
            }}
          />
        )),
      )}
      <section
        data-testid="nib-debug-panel"
        aria-label="Nib debug: the text Nib reads"
        style={{
          position: 'fixed',
          left: `${panel.left}px`,
          top: `${panel.top}px`,
          width: `${panel.width}px`,
          maxHeight: `${panel.maxHeight}px`,
          overflow: 'auto',
          boxSizing: 'border-box',
          padding: '8px',
          background: 'rgba(20, 20, 24, 0.92)',
          color: '#f2f2f2',
          font: FONT,
          borderRadius: '6px',
          boxShadow: '0 2px 10px rgba(0, 0, 0, 0.35)',
          pointerEvents: 'auto',
        }}
      >
        <strong data-testid="nib-debug-title">{view.title}</strong>
        {view.facts.map((fact) => (
          <div key={fact}>{fact}</div>
        ))}
        {view.paragraphs.map((p) => (
          <div
            key={p.index}
            style={{
              marginTop: '6px',
              borderLeft: `3px solid ${tint(p.index, 0.9)}`,
              paddingLeft: '6px',
            }}
          >
            <div style={{ opacity: 0.7 }}>
              ¶{p.index + 1} [{p.start}–{p.end}]{p.skip ? ` skipped: ${p.skip}` : ''}
            </div>
            <div
              data-testid="nib-debug-text"
              style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
            >
              {p.text}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
