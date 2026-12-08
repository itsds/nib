import type { Adapter } from '../content/adapters/adapter';
import { OBJECT_CHAR } from '../core/normalize';
import { type SkipReason, paragraphs } from '../core/segment';

/**
 * What the developer debug overlay shows for one field (docs/PLAN.md task
 * 2.12): each paragraph Nib extracted, where Chrome draws it, and the model
 * text, so you can check that Nib reads exactly what you typed (quotes,
 * signatures and suggestions left out). Dev, debug and E2E builds only.
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DebugParagraph {
  index: number;
  start: number;
  end: number;
  /** The model text, with invisible parts shown (see `shown`). */
  text: string;
  skip?: SkipReason;
  boxes: Box[];
}

export interface DebugView {
  /** Quirk, kind and text version. */
  title: string;
  facts: string[];
  paragraphs: DebugParagraph[];
  panel: { left: number; top: number; width: number; maxHeight: number };
}

/** More paragraphs than this are listed but not drawn. */
export const MAX_DRAWN = 200;
const PANEL_WIDTH = 340;
const GAP = 8;

/** Model text as the panel shows it: an opaque island and a line break inside a paragraph are visible. */
export function shown(text: string): string {
  return text.replaceAll(OBJECT_CHAR, '[object]').replaceAll('\n', '↵\n');
}

/** Next to the field: on the right if it fits, else the left, else below; always on screen. */
export function placePanel(
  field: Box,
  viewport: { width: number; height: number },
): DebugView['panel'] {
  const width = Math.min(PANEL_WIDTH, viewport.width - 2 * GAP);
  const right = field.left + field.width + GAP;
  let left: number;
  let top = field.top;
  if (right + width <= viewport.width - GAP) left = right;
  else if (field.left - GAP - width >= GAP) left = field.left - GAP - width;
  else {
    left = field.left;
    top = field.top + field.height + GAP;
  }
  left = Math.max(GAP, Math.min(left, viewport.width - GAP - width));
  top = Math.max(GAP, Math.min(top, viewport.height - GAP - 120));
  return { left, top, width, maxHeight: Math.max(120, viewport.height - top - GAP) };
}

const box = ({ left, top, width, height }: DOMRect): Box => ({ left, top, width, height });

/** Reads the adapter and layout. Call it in an animation frame's read phase. */
export function describe(adapter: Adapter, viewport: { width: number; height: number }): DebugView {
  const snapshot = adapter.getText();
  const live = adapter.liveCheck();
  const list = paragraphs(snapshot.text, snapshot.blockBreaks);
  const drawn = list.slice(0, MAX_DRAWN);
  return {
    title: `${adapter.quirk?.name ?? 'no quirk'} · ${adapter.kind} · v${snapshot.version}`,
    facts: [
      `${snapshot.text.length} model characters (${snapshot.dom.length} on the page)`,
      `${list.length} paragraph${list.length === 1 ? '' : 's'}${
        list.length > drawn.length ? `, first ${drawn.length} drawn` : ''
      }`,
      live.on ? 'Live check: on' : `Live check: off (${live.reason})`,
    ],
    paragraphs: list.map((p, index) => ({
      index,
      start: p.start,
      end: p.end,
      text: shown(p.text),
      ...(p.skip ? { skip: p.skip } : {}),
      boxes: index < MAX_DRAWN ? adapter.rangeRects(p.start, p.end).map(box) : [],
    })),
    panel: placePanel(box(adapter.el.getBoundingClientRect()), viewport),
  };
}
