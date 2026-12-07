/**
 * Where the Nib Badge goes (task 1.5, OVL-19). Pure: the caller passes the
 * field's rectangle and a hit test. The Badge sits inside a corner of the
 * field, bottom-right first; a corner where a site button (send, emoji…) is
 * on top is skipped.
 */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Spot {
  x: number;
  y: number;
  corner: 'bottom-right' | 'top-right' | 'bottom-left' | 'top-left' | 'right';
}

export const BADGE_INSET = 6;

export function badgeCandidates(field: Box, size: number, inset = BADGE_INSET): Spot[] {
  const height = field.bottom - field.top;
  const right = field.right - size - inset;
  const left = field.left + inset;
  // A one-line field has room for one row only: centre the Badge vertically.
  if (height < size + inset * 2) {
    const y = field.top + (height - size) / 2;
    return [
      { x: right, y, corner: 'right' },
      { x: right - size - inset, y, corner: 'right' },
    ];
  }
  const top = field.top + inset;
  const bottom = field.bottom - size - inset;
  return [
    { x: right, y: bottom, corner: 'bottom-right' },
    { x: right, y: top, corner: 'top-right' },
    { x: left, y: bottom, corner: 'bottom-left' },
    { x: left, y: top, corner: 'top-left' },
  ];
}

/**
 * The first free candidate. `isFree(x, y)` is asked about the Badge's centre
 * and corners. Null when the field is off-screen or every corner is taken.
 */
export function chooseBadgeSpot(
  field: Box,
  size: number,
  viewport: { width: number; height: number },
  isFree: (x: number, y: number) => boolean,
): Spot | null {
  for (const spot of badgeCandidates(field, size)) {
    if (
      spot.x < 0 ||
      spot.y < 0 ||
      spot.x + size > viewport.width ||
      spot.y + size > viewport.height
    ) {
      continue;
    }
    const points: [number, number][] = [
      [spot.x + size / 2, spot.y + size / 2],
      [spot.x + 1, spot.y + 1],
      [spot.x + size - 1, spot.y + 1],
      [spot.x + 1, spot.y + size - 1],
      [spot.x + size - 1, spot.y + size - 1],
    ];
    if (points.every(([x, y]) => isFree(x, y))) return spot;
  }
  return null;
}

/** A hit test for `chooseBadgeSpot`: the top element at a point (Nib's own layer ignored) must be the field. */
export function fieldHitTest(doc: Document, field: Element, nibHost: Element | null) {
  return (x: number, y: number): boolean => {
    const top = doc.elementsFromPoint(x, y).find((el) => el !== nibHost);
    return top !== undefined && (top === field || field.contains(top));
  };
}

/** Where the panel goes: below the field if there's room, else above, else the top right of the window. */
export function panelPlacement(
  field: Box | null,
  viewport: { width: number; height: number },
  size: { width: number; minHeight: number } = { width: 460, minHeight: 260 },
): { left: number; top?: number; bottom?: number; maxHeight: number } {
  const margin = 8;
  const width = Math.min(size.width, viewport.width - margin * 2);
  const corner = {
    left: Math.max(margin, viewport.width - width - margin),
    top: margin,
    maxHeight: viewport.height - margin * 2,
  };
  if (!field) return corner;
  const left = Math.min(Math.max(field.left, margin), viewport.width - width - margin);
  const below = viewport.height - field.bottom - margin * 2;
  const above = field.top - margin * 2;
  if (below >= size.minHeight || (below >= above && below >= 160)) {
    return { left, top: field.bottom + margin, maxHeight: below };
  }
  if (above >= 160) {
    return { left, bottom: viewport.height - field.top + margin, maxHeight: above };
  }
  return corner;
}
