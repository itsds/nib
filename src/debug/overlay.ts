import { h, render } from 'preact';
import type { Adapter } from '../content/adapters/adapter';
import { DebugOverlay } from './DebugOverlay';
import { describe } from './view';

/**
 * Runs the developer debug overlay in one frame (docs/PLAN.md task 2.12).
 * It follows the adapter of the field you're in and redraws in an animation
 * frame after the text or the layout changes: layout is read first, then
 * written once (CLAUDE.md performance rule). It renders in Nib's own Shadow
 * DOM layer, never in the page. Dev, debug and E2E builds only.
 */
export interface DebugOverlayController {
  setEnabled(on: boolean): void;
  follow(adapter: Adapter | null): void;
  destroy(): void;
}

export function createDebugOverlay(options: {
  /** Nib's layer root, created on first use. */
  root: () => ShadowRoot;
  win?: Window;
}): DebugOverlayController {
  const win = options.win ?? window;
  let enabled = false;
  let adapter: Adapter | null = null;
  let stops: (() => void)[] = [];
  let frame = 0;
  let mount: HTMLElement | null = null;

  function unwatch(): void {
    for (const stop of stops) stop();
    stops = [];
  }

  function watch(): void {
    unwatch();
    if (!enabled || !adapter || adapter.destroyed) return;
    stops = [adapter.onChange(schedule), adapter.onLayoutChange(schedule)];
  }

  function clear(): void {
    if (!mount) return;
    render(null, mount);
    mount.remove();
    mount = null;
  }

  function draw(): void {
    if (!enabled || !adapter || adapter.destroyed || !adapter.el.isConnected) {
      clear();
      return;
    }
    // Read phase: text, then every rect.
    const view = describe(adapter, { width: win.innerWidth, height: win.innerHeight });
    // Write phase.
    if (!mount) {
      mount = win.document.createElement('div');
      options.root().append(mount);
    }
    render(h(DebugOverlay, { view }), mount);
  }

  function schedule(): void {
    if (frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  }

  return {
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      watch();
      if (on) schedule();
      else clear();
    },
    follow(next) {
      if (next === adapter) return;
      adapter = next;
      watch();
      schedule();
    },
    destroy() {
      enabled = false;
      adapter = null;
      unwatch();
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      clear();
    },
  };
}
