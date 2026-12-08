import type { Timers } from '../scheduler';

/**
 * When the suggestion card opens and closes under the pointer (docs/PLAN.md
 * section 3.3, step 9; task 3.8). Pure: the caller says what is under the
 * pointer and draws the card.
 *
 * - Resting on an underline for the hover delay opens its card (250 ms).
 * - A click on an underlined word opens it at once. The click itself still
 *   reaches the editor and places the caret (OVL-13).
 * - Leaving the underline closes the card after a grace period, so the pointer
 *   can travel to it; over the card it stays open.
 * - Nothing opens unless you hover or click (USR-01), and a hover card never
 *   takes focus (OVL-16). A card opened from the keyboard isn't closed by the
 *   pointer.
 */

export interface HoverTarget {
  /** The issue's identity: the same issue on another line has the same id. */
  id: string;
}

export interface HoverOptions<T extends HoverTarget> {
  /** The underline under a point, from the last frame drawn. */
  at(x: number, y: number): T | null;
  openMs: () => number;
  closeMs: number;
  /** The open card: its issue, and whether the keyboard opened it. */
  current(): { id: string; focused: boolean } | null;
  open(target: T, how: 'hover' | 'click'): void;
  close(): void;
  timers?: Timers;
}

export interface HoverController {
  move(x: number, y: number): void;
  click(x: number, y: number): void;
  /** The pointer entered or left the card. */
  enterCard(): void;
  leaveCard(): void;
  /** Forget pending opens and closes (typing, scrolling, a card closed). */
  reset(): void;
  destroy(): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createHoverController<T extends HoverTarget>(
  options: HoverOptions<T>,
): HoverController {
  const timers = options.timers ?? realTimers;
  let opening: { id: string; handle: unknown } | null = null;
  let closing: unknown = null;
  let overCard = false;
  let destroyed = false;

  function stopOpening(): void {
    if (opening) timers.clear(opening.handle);
    opening = null;
  }

  function stopClosing(): void {
    if (closing !== null) timers.clear(closing);
    closing = null;
  }

  /** Close a hover card after the grace period, unless the pointer comes back. */
  function closeSoon(): void {
    const card = options.current();
    if (!card || card.focused || closing !== null) return;
    closing = timers.set(() => {
      closing = null;
      const now = options.current();
      if (now && !now.focused && !overCard) options.close();
    }, options.closeMs);
  }

  return {
    move(x, y) {
      if (destroyed) return;
      const hit = options.at(x, y);
      const card = options.current();
      if (!hit) {
        stopOpening();
        if (!overCard) closeSoon();
        return;
      }
      if (card?.id === hit.id) {
        stopOpening();
        stopClosing();
        return;
      }
      if (opening?.id === hit.id) return;
      stopOpening();
      // A card opened from the keyboard stays until you close it.
      if (card?.focused) return;
      const id = hit.id;
      opening = {
        id,
        handle: timers.set(() => {
          opening = null;
          // Still there after the delay: the pointer rested on it.
          stopClosing();
          options.open(hit, 'hover');
        }, options.openMs()),
      };
    },
    click(x, y) {
      if (destroyed) return;
      const hit = options.at(x, y);
      if (!hit) return;
      stopOpening();
      stopClosing();
      if (options.current()?.id !== hit.id) options.open(hit, 'click');
    },
    enterCard() {
      overCard = true;
      stopClosing();
      stopOpening();
    },
    leaveCard() {
      overCard = false;
      closeSoon();
    },
    reset() {
      stopOpening();
      stopClosing();
      overCard = false;
    },
    destroy() {
      destroyed = true;
      stopOpening();
      stopClosing();
    },
  };
}
