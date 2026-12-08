import { toDictionary, touchesDictionary } from '../core/issues';
import { HOVER_CLOSE_MS } from '../shared/constants';
import type { LiveIssue } from '../shared/messages';
import type { Category } from '../shared/settings';
import type { Adapter, ReplaceResult } from './adapters/adapter';
import type { LiveField, PlacedIssue } from './live/field';
import type { Box } from './live/geometry';
import { createHoverController } from './live/hover';
import { type Drawn, type UnderlineOverlay, clientBox, drawnId, kindOf } from './live/overlay';
import { CATEGORY_LABELS, type CardProps } from './ui/Card';

/**
 * Suggestion cards for one document (docs/PLAN.md section 3.3, steps 9-10;
 * task 3.8): when a card opens, where it sits, and what its buttons do.
 *
 * - Hover (after the hover delay) or a click on an underlined word opens a
 *   card that never takes focus (OVL-13, OVL-16). Nothing opens on its own
 *   (USR-01). Typing or pressing a key closes it.
 * - The `next-issue` command opens a focused card on the next underline after
 *   the caret, scrolling it into view first if needed (OVL-15).
 * - The card follows its underline as the page scrolls, and closes when the
 *   underline goes (edited away, accepted, scrolled out of view).
 * - Accept applies the fix through the Applier; if the text changed it says
 *   so and checks again (APL-01). Dismiss, Add to dictionary and Turn off
 *   this type hide the issues at once in every field of the page (USR-03).
 */

export type CardState = CardProps;

/** What a card's buttons ask of the page: settings live in the background. */
export interface CardPorts {
  /** Remember a dismissal for 30 days, by its key (task 3.10). */
  dismissAdd(key: string): Promise<void>;
  dictionaryAdd(word: string): Promise<'added' | 'exists' | 'full'>;
  categoryOff(category: Category): Promise<void>;
}

export interface CardsOptions {
  overlay: () => UnderlineOverlay | null;
  /** The LiveField of the field you are in, for `next-issue`. */
  focusedField: () => LiveField | null;
  hoverDelayMs: () => number;
  /** Draw the card, or remove it with null. */
  show(card: CardState | null): void;
  toast(text: string, ok: boolean): void;
  /** Hide issues in every field of the page now. Returns a handle the background confirms. */
  hide(test: (issue: LiveIssue) => boolean, reason: HideReason): HideHandle;
  /** Puts focus and the caret back in the editor (Esc). */
  restorer(el: HTMLElement): () => void;
  ports: CardPorts;
  /** Nib's host element: events inside Nib's own UI come from it. */
  host: () => Element | null;
  signal: AbortSignal;
  win?: Window;
}

export type HideReason = 'dismiss' | 'dictionary' | 'category';

export interface HideHandle {
  /** The background saved the change: it filters these issues from now on. */
  confirm(): void;
}

export interface Cards {
  /** The `next-issue` command. False when this field has nothing to show. */
  next(): boolean;
  /** Open a focused card on one issue (the panel's list). False when it is gone. */
  show(live: LiveField, id: string): boolean;
  /** Called by the overlay after each frame. */
  drawn(drawn: readonly Drawn[]): void;
  close(): void;
  /** The open card (tests). */
  current(): { id: string; focused: boolean } | null;
}

export const CARD_MESSAGES = {
  stale: 'Text changed — rechecking',
  blocked: "This field can't be edited right now.",
  island: "Nib can't change that part: it holds a mention or a link.",
  unsupported: "Couldn't apply the fix here. Edit it by hand.",
  failed: "Couldn't apply the fix cleanly. Press Ctrl+Z to undo.",
  dismissFailed: "Couldn't remember this: it's hidden on this page only.",
  dictionaryFull: 'Your dictionary is full (5,000 entries). Remove some in Options.',
  dictionaryFailed: "Couldn't save the word. Try again from Options.",
  categoryFailed: "Couldn't change the setting. Try again from Options.",
  noIssues: 'No suggestions in this field.',
  outOfView: "Couldn't show the next suggestion: something on the page covers it.",
} as const;

/** A card waits this many frames for its underline after scrolling to it. */
const REVEAL_FRAMES = 3;

interface Open {
  live: LiveField;
  issue: PlacedIssue;
  anchor: Box;
  focused: boolean;
  /** Esc puts focus and the caret back (focused cards). */
  restore: (() => void) | null;
}

function sameBox(a: Box, b: Box): boolean {
  return a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
}

/** Scroll the field and the page so a span is in view (`next-issue`). Reads and writes layout. */
function reveal(adapter: Adapter, start: number, end: number, win: Window): void {
  const first = adapter.rangeRects(start, end)[0];
  if (!first) return;
  let top = first.top;
  let bottom = first.bottom;
  const doc = win.document;
  for (let node: Element | null = adapter.el; node; node = node.parentElement) {
    if (node === doc.body || node === doc.documentElement) break;
    const style = win.getComputedStyle(node);
    if (!/(auto|scroll)/.test(style.overflowY) || node.scrollHeight <= node.clientHeight) continue;
    const box = clientBox(node);
    if (top >= box.top && bottom <= box.bottom) continue;
    const before = node.scrollTop;
    node.scrollTop += (top + bottom) / 2 - (box.top + box.bottom) / 2;
    const moved = node.scrollTop - before;
    top -= moved;
    bottom -= moved;
  }
  if (top < 0 || bottom > win.innerHeight) {
    win.scrollBy({ top: (top + bottom) / 2 - win.innerHeight / 2, behavior: 'instant' });
  }
}

export function createCards(options: CardsOptions): Cards {
  const win = options.win ?? window;
  const doc = win.document;
  let open: Open | null = null;
  /** `next-issue` scrolled to an issue: open its card once it is drawn. */
  let pending: { live: LiveField; id: string; frames: number } | null = null;
  let closeFrame = 0;
  /** The field's background under the open card (OVL-10). */
  let tone: Drawn['tone'] = 'light';

  function idOf(live: LiveField, issue: PlacedIssue): string {
    return drawnId({ live, issue });
  }

  function viewport() {
    return { width: win.innerWidth, height: win.innerHeight };
  }

  function render(): void {
    if (!open) return;
    const { live, issue, anchor, focused } = open;
    const opened = open;
    const offerDictionary =
      issue.category === 'spelling' &&
      issue.original.trim().length <= 64 &&
      !/[\r\n]/.test(issue.original);
    options.show({
      id: idOf(live, issue),
      issue: {
        original: issue.original,
        replacements: issue.replacements,
        explanation: issue.explanation,
        category: issue.category,
        kind: kindOf(issue.category),
      },
      anchor,
      viewport: viewport(),
      tone,
      focused,
      actions: {
        accept: (choice) => void accept(opened, choice),
        dismiss: () => dismiss(opened),
        ...(offerDictionary ? { addToDictionary: () => addToDictionary(opened) } : {}),
        turnOff: () => turnOff(opened),
        close: (restore) => close(restore),
        enter: () => hover.enterCard(),
        leave: () => hover.leaveCard(),
      },
    });
  }

  function openCard(drawn: Drawn, focused: boolean): void {
    pending = null;
    const restore =
      focused && open?.focused
        ? open.restore
        : focused
          ? options.restorer(drawn.live.adapter.el)
          : null;
    open = { live: drawn.live, issue: drawn.issue, anchor: drawn.box, focused, restore };
    tone = drawn.tone;
    render();
  }

  function close(restore = false): void {
    pending = null;
    hover.reset();
    if (!open) return;
    const back = restore ? open.restore : null;
    open = null;
    options.show(null);
    back?.();
  }

  const hover = createHoverController<Drawn & { id: string }>({
    at: (x, y) => {
      const hit = options.overlay()?.issueAt(x, y);
      return hit ? { ...hit, id: drawnId(hit) } : null;
    },
    openMs: options.hoverDelayMs,
    closeMs: HOVER_CLOSE_MS,
    current: () => (open ? { id: idOf(open.live, open.issue), focused: open.focused } : null),
    open: (target) => openCard(target, false),
    close: () => close(false),
  });

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  async function accept(card: Open, choice: number): Promise<void> {
    const { live, issue } = card;
    // The card goes at once; the Applier puts focus and the caret in the editor.
    if (open === card) close(false);
    let result: ReplaceResult;
    try {
      result = await live.accept(issue.id, choice);
    } catch {
      result = { status: 'failed', rollbacks: 0 };
    }
    if (result.status === 'applied') return;
    // Nothing changed: a keyboard user gets focus back where it was.
    card.restore?.();
    switch (result.status) {
      case 'unchanged':
      case 'gone':
        return;
      case 'stale':
        // APL-01: nothing changed. Check the paragraph again now.
        options.toast(CARD_MESSAGES.stale, true);
        live.request(0);
        return;
      default:
        options.toast(CARD_MESSAGES[result.status], false);
    }
  }

  function dismiss(card: Open): void {
    const { key } = card.issue;
    // Gone at once in every field of the page; the background keeps it
    // dismissed for 30 days, in every tab (task 3.10, USR-02).
    const handle = options.hide((issue) => issue.key === key, 'dismiss');
    close(card.focused);
    options.ports.dismissAdd(key).then(
      () => handle.confirm(),
      () => options.toast(CARD_MESSAGES.dismissFailed, false),
    );
  }

  function addToDictionary(card: Open): void {
    const word = card.issue.original.trim();
    const dictionary = toDictionary([word]);
    const handle = options.hide(
      (issue) => touchesDictionary(issue.original, issue.replacements[0] ?? '', dictionary),
      'dictionary',
    );
    close(card.focused);
    options.ports.dictionaryAdd(word).then(
      (result) => {
        if (result === 'full') options.toast(CARD_MESSAGES.dictionaryFull, false);
        else handle.confirm();
      },
      () => options.toast(CARD_MESSAGES.dictionaryFailed, false),
    );
  }

  function turnOff(card: Open): void {
    const { category } = card.issue;
    const handle = options.hide((issue) => issue.category === category, 'category');
    close(card.focused);
    options.ports.categoryOff(category).then(
      () => {
        handle.confirm();
        options.toast(
          `${CATEGORY_LABELS[category]} checks are off. Turn them on in Options.`,
          true,
        );
      },
      () => options.toast(CARD_MESSAGES.categoryFailed, false),
    );
  }

  // ---------------------------------------------------------------------------
  // The page: pointer, keys, frames
  // ---------------------------------------------------------------------------

  function fromNib(event: Event): boolean {
    const host = options.host();
    return host !== null && event.target === host;
  }

  const listen = { capture: true, passive: true, signal: options.signal };
  doc.addEventListener(
    'mousemove',
    (event) => {
      if (fromNib(event)) return;
      // Cheap when nothing is underlined: no lookups at all.
      if (!open && !options.overlay()?.drawn().length) return;
      hover.move(event.clientX, event.clientY);
    },
    listen,
  );
  doc.addEventListener(
    'click',
    (event) => {
      if (fromNib(event) || !event.isTrusted) return;
      const hit = options.overlay()?.issueAt(event.clientX, event.clientY);
      // The click still places the caret (OVL-13); the card opens at once.
      if (hit) hover.click(event.clientX, event.clientY);
      else if (open) close(false);
    },
    listen,
  );
  // Typing closes a hover card; the work waits for the next frame.
  doc.addEventListener(
    'keydown',
    (event) => {
      if (fromNib(event) || !open || open.focused || closeFrame) return;
      closeFrame = win.requestAnimationFrame(() => {
        closeFrame = 0;
        if (open && !open.focused) close(false);
      });
    },
    listen,
  );
  options.signal.addEventListener('abort', () => {
    hover.destroy();
    if (closeFrame) win.cancelAnimationFrame(closeFrame);
    open = null;
    pending = null;
  });

  /** After each overlay frame: the card follows its underline, or closes with it. */
  function onDrawn(drawn: readonly Drawn[]): void {
    if (pending) {
      const { live, id } = pending;
      const target = drawn.find((d) => d.live === live && d.issue.id === id);
      if (target) {
        openCard(target, true);
        return;
      }
      pending.frames += 1;
      if (pending.frames >= REVEAL_FRAMES) {
        pending = null;
        options.toast(CARD_MESSAGES.outOfView, false);
      }
    }
    if (!open) return;
    const { live, issue } = open;
    const lines = drawn.filter((d) => d.live === live && d.issue.id === issue.id);
    const line = lines.find((d) => sameBox(d.box, open?.anchor ?? d.box)) ?? lines[0];
    if (!line) {
      close(open.focused);
      return;
    }
    open.issue = line.issue;
    if (!sameBox(line.box, open.anchor) || line.tone !== tone) {
      open.anchor = line.box;
      tone = line.tone;
      render();
    }
  }

  function next(): boolean {
    const live = open?.focused ? open.live : options.focusedField();
    if (!live || live.destroyed) return false;
    live.sync();
    const issues = live.issues();
    const first = issues[0];
    if (!first) {
      options.toast(CARD_MESSAGES.noIssues, true);
      return true;
    }
    const after =
      open?.live === live ? open.issue.start + 1 : (live.adapter.getSelection()?.end ?? 0);
    focusOn(live, issues.find((issue) => issue.start >= after) ?? first);
    return true;
  }

  /** A focused card on `target`, scrolled into view first if needed. */
  function focusOn(live: LiveField, target: PlacedIssue): void {
    const drawn = options
      .overlay()
      ?.drawn()
      .find((d) => d.live === live && d.issue.id === target.id);
    if (drawn) {
      openCard(drawn, true);
      return;
    }
    // Off screen: scroll to it, then open its card when it is drawn.
    if (open) close(false);
    pending = { live, id: target.id, frames: 0 };
    reveal(live.adapter, target.start, target.end, win);
    options.overlay()?.schedule();
  }

  function show(live: LiveField, id: string): boolean {
    if (live.destroyed) return false;
    live.sync();
    const target = live.issues().find((issue) => issue.id === id);
    if (!target) return false;
    focusOn(live, target);
    return true;
  }

  return {
    next,
    show,
    drawn: onDrawn,
    close: () => close(false),
    current: () => (open ? { id: idOf(open.live, open.issue), focused: open.focused } : null),
  };
}
