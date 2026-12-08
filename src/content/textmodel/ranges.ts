import type { OffsetMap } from '../../core/indexmap';
import type { Extraction, Piece, Point } from './extract';

/**
 * Offsets ↔ DOM positions (docs/PLAN.md task 2.3), in both directions.
 *
 * Two layers: `pointAt` and `offsetAt` work in the extracted DOM text
 * (textmodel/extract.ts); `rangeFor` and `offsetsFor` work in model text,
 * going through the normalisation map (core/normalize.ts) first. Text
 * controls need no DOM walk: their DOM text is their value, so
 * `valueOffsets` only applies the map.
 *
 * Model ranges are mapped inward: invisible characters at either edge of a
 * span (a zero-width space before a word) stay outside it, so an edit never
 * deletes them from the page (TXT-03).
 */

export type Side = 'start' | 'end';

function indexIn(node: Node): number {
  let index = 0;
  for (let n = node.previousSibling; n; n = n.previousSibling) index += 1;
  return index;
}

function beforeNode(node: Node): Point {
  return { node: node.parentNode ?? node, offset: node.parentNode ? indexIn(node) : 0 };
}

function afterNode(node: Node): Point {
  return { node: node.parentNode ?? node, offset: node.parentNode ? indexIn(node) + 1 : 0 };
}

/** The DOM point just before the piece's first character. */
function startOf(piece: Piece): Point {
  switch (piece.kind) {
    case 'text':
    case 'space':
      return { node: piece.node, offset: piece.from };
    case 'break':
      return piece.before;
    case 'object':
      return beforeNode(piece.el);
  }
}

/** The DOM point just after the piece's character at `offset - 1` (the last one by default). */
function endOf(piece: Piece, offset = piece.end): Point {
  switch (piece.kind) {
    case 'text':
      return { node: piece.node, offset: piece.from + (offset - piece.start) };
    case 'space':
      return { node: piece.node, offset: piece.to };
    case 'break':
      return piece.after;
    case 'object':
      return afterNode(piece.el);
  }
}

/** The piece holding the character at `offset` (binary search: pieces are in order). */
function pieceAt(pieces: readonly Piece[], offset: number): Piece | null {
  let lo = 0;
  let hi = pieces.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const piece = pieces[mid] as Piece;
    if (offset < piece.start) hi = mid - 1;
    else if (offset >= piece.end) lo = mid + 1;
    else return piece;
  }
  return null;
}

/**
 * The DOM point for a DOM-text offset. `start`: right before the character at
 * `offset` (where a Range starts). `end`: right after the one before it
 * (where a Range ends).
 */
export function pointAt(ex: Extraction, offset: number, side: Side): Point {
  const { pieces, host } = ex;
  const first = pieces[0];
  const last = pieces.at(-1);
  if (!first || !last) return { node: host, offset: side === 'start' ? 0 : host.childNodes.length };
  const at = Math.min(Math.max(0, offset), ex.text.length);
  if (side === 'start') {
    const piece = pieceAt(pieces, at);
    if (!piece) return endOf(last);
    if (piece.kind === 'text') return { node: piece.node, offset: piece.from + at - piece.start };
    return startOf(piece);
  }
  if (at === 0) return startOf(first);
  const piece = pieceAt(pieces, at - 1) as Piece;
  return endOf(piece, at);
}

/** -1, 0 or 1: is `a` before, at or after `b`? */
export function comparePoints(a: Point, b: Point): number {
  const doc = a.node.ownerDocument ?? (a.node as Document);
  const range = doc.createRange();
  range.setStart(b.node, b.offset);
  range.collapse(true);
  return range.comparePoint(a.node, a.offset);
}

/** The DOM-text offset of a DOM point. A point inside a skipped or opaque part maps to the next character after it. */
export function offsetAt(ex: Extraction, point: Point): number {
  const { pieces } = ex;
  if (point.node.nodeType === Node.TEXT_NODE) {
    for (const piece of pieces) {
      if (piece.kind === 'text' && piece.node === point.node) {
        const length = piece.end - piece.start;
        if (point.offset >= piece.from && point.offset <= piece.from + length) {
          return piece.start + point.offset - piece.from;
        }
      } else if (piece.kind === 'space' && piece.node === point.node) {
        if (point.offset >= piece.from && point.offset <= piece.to) {
          return point.offset === piece.from ? piece.start : piece.end;
        }
      }
    }
  }
  for (const piece of pieces) {
    if (comparePoints(point, startOf(piece)) <= 0) return piece.start;
    // At (or inside) the end of a break or an object: right after it.
    if (comparePoints(point, endOf(piece)) <= 0) return piece.end;
  }
  return ex.text.length;
}

/** A Range over DOM-text offsets [start, end). */
export function domRange(ex: Extraction, start: number, end: number): Range {
  const range = ex.host.ownerDocument.createRange();
  const from = pointAt(ex, start, 'start');
  const to = end > start ? pointAt(ex, end, 'end') : from;
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

/** Model offsets → DOM-text offsets, with invisible characters at the edges left outside. */
export function valueOffsets(
  map: OffsetMap,
  start: number,
  end: number,
): { start: number; end: number } {
  const from = map.toSource(start, 'end');
  if (end <= start) return { start: from, end: from };
  return { start: from, end: Math.max(from, map.toSource(end, 'start')) };
}

/** A DOM Range for model offsets [start, end). */
export function rangeFor(ex: Extraction, map: OffsetMap, start: number, end: number): Range {
  const offsets = valueOffsets(map, start, end);
  return domRange(ex, offsets.start, offsets.end);
}

/** Model offsets for a DOM Range (a selection, say). */
export function offsetsFor(
  ex: Extraction,
  map: OffsetMap,
  range: Range,
): { start: number; end: number } {
  const start = map.toTarget(
    offsetAt(ex, { node: range.startContainer, offset: range.startOffset }),
    'start',
  );
  const end = range.collapsed
    ? start
    : map.toTarget(offsetAt(ex, { node: range.endContainer, offset: range.endOffset }), 'end');
  return { start, end: Math.max(start, end) };
}
