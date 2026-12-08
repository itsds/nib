/**
 * Geometry of underlines (docs/PLAN.md section 3.3, step 8; task 3.6). Pure:
 * the overlay reads rects from the page, these functions decide what is
 * drawn. Boxes are client coordinates in CSS pixels.
 */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function toBox(rect: Box): Box {
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

/** The common part of two boxes, or null when they don't overlap. */
export function intersect(a: Box, b: Box): Box | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

/** Below this, a rect is the empty box Chrome gives for a line end or a collapsed span. */
const MIN_SIZE = 0.5;
/** Rects closer than this on one line are one piece (formatting boundaries split them). */
const JOIN_GAP = 1;

function sameLine(a: Box, b: Box): boolean {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlap > Math.min(a.bottom - a.top, b.bottom - b.top) / 2;
}

/**
 * The span's line boxes (OVL-09): empty rects dropped, and the pieces of one
 * line (bold inside a word, a link) joined, in reading order.
 */
export function lineBoxes(rects: readonly Box[]): Box[] {
  const boxes = rects
    .filter((r) => r.right - r.left >= MIN_SIZE && r.bottom - r.top >= MIN_SIZE)
    .map(toBox)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: Box[] = [];
  for (const box of boxes) {
    const last = lines.at(-1);
    if (
      last &&
      sameLine(last, box) &&
      box.left <= last.right + JOIN_GAP &&
      box.right >= last.left - JOIN_GAP
    ) {
      last.left = Math.min(last.left, box.left);
      last.right = Math.max(last.right, box.right);
      last.top = Math.min(last.top, box.top);
      last.bottom = Math.max(last.bottom, box.bottom);
    } else {
      lines.push(box);
    }
  }
  return lines;
}

/** How far above a line's bottom its underline sits. */
export const UNDERLINE_OFFSET = 1;

/**
 * The visible part of each line of a span (OVL-02, OVL-08): a line is drawn
 * if the spot where its underline goes is inside `clip`, and is cut to the
 * clip's sides. The top is cut too, so a hit test lands on visible text.
 */
export function segments(rects: readonly Box[], clip: Box): Box[] {
  const out: Box[] = [];
  for (const line of lineBoxes(rects)) {
    const y = line.bottom - UNDERLINE_OFFSET;
    if (y < clip.top || y > clip.bottom) continue;
    const left = Math.max(line.left, clip.left);
    const right = Math.min(line.right, clip.right);
    if (right - left < 1) continue;
    out.push({ left, right, top: Math.max(line.top, clip.top), bottom: line.bottom });
  }
  return out;
}

/** Where to hit-test a segment (OVL-07): the middle of its visible text. */
export function probe(segment: Box): { x: number; y: number } {
  return { x: (segment.left + segment.right) / 2, y: (segment.top + segment.bottom) / 2 };
}

/** Is any of these rects inside the clip? Units on screen are sent first (TIM-06). */
export function anyVisible(rects: readonly Box[], clip: Box): boolean {
  return rects.some((rect) => intersect(rect, clip) !== null);
}

export interface Size {
  width: number;
  height: number;
}

export interface CardSpot {
  left: number;
  top: number;
  /** Below the word, or flipped above it. */
  side: 'below' | 'above';
}

/** Space between the word and its card. */
export const CARD_GAP = 6;
/** The card keeps this far from the window's edges. */
export const CARD_MARGIN = 8;

/**
 * Where a card goes for a word (OVL-14): below it, or above it when there is
 * more room there, and always inside the window. A card taller or wider than
 * the window starts at its margin; the card scrolls inside.
 */
export function placeCard(word: Box, card: Size, viewport: Size): CardSpot {
  const below = viewport.height - CARD_MARGIN - (word.bottom + CARD_GAP);
  const above = word.top - CARD_GAP - CARD_MARGIN;
  const side = below >= card.height || below >= above ? 'below' : 'above';
  const wanted = side === 'below' ? word.bottom + CARD_GAP : word.top - CARD_GAP - card.height;
  const clamp = (value: number, size: number, room: number) =>
    Math.max(CARD_MARGIN, Math.min(value, room - CARD_MARGIN - size));
  return {
    left: clamp(word.left, card.width, viewport.width),
    top: clamp(wanted, card.height, viewport.height),
    side,
  };
}
