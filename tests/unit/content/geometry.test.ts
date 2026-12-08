import { describe, expect, it } from 'vitest';
import {
  anyVisible,
  intersect,
  lineBoxes,
  probe,
  segments,
  toBox,
} from '../../../src/content/live/geometry';

const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

describe('underline geometry', () => {
  it('intersects boxes', () => {
    expect(intersect(box(0, 0, 10, 10), box(5, 5, 20, 20))).toEqual(box(5, 5, 10, 10));
    expect(intersect(box(0, 0, 10, 10), box(10, 0, 20, 10))).toBeNull();
    expect(toBox({ ...box(1, 2, 3, 4), width: 2 } as never)).toEqual(box(1, 2, 3, 4));
  });

  it('OVL-09: one box per line; pieces of a line are joined, empty rects dropped', () => {
    const rects = [
      box(40, 0, 60, 20),
      box(10, 0, 40, 18), // bold part of the same word, a little shorter
      box(60, 0, 60, 20), // the empty rect at a line end
      box(0, 22, 30, 42), // the next line
    ];
    expect(lineBoxes(rects)).toEqual([box(10, 0, 60, 20), box(0, 22, 30, 42)]);
    // Two pieces far apart on one line stay two (a span around an image).
    expect(lineBoxes([box(0, 0, 10, 20), box(50, 0, 60, 20)])).toHaveLength(2);
  });

  it('OVL-02, OVL-08: only the visible part of each line is drawn', () => {
    const clip = box(0, 0, 100, 50);
    // Inside: drawn whole.
    expect(segments([box(10, 10, 40, 30)], clip)).toEqual([box(10, 10, 40, 30)]);
    // Cut at the right edge, and at the top for a line half scrolled away.
    expect(segments([box(80, -10, 140, 12)], clip)).toEqual([box(80, 0, 100, 12)]);
    // The underline's spot is outside: not drawn.
    expect(segments([box(10, 45, 40, 65)], clip)).toEqual([]);
    expect(segments([box(10, -30, 40, -5)], clip)).toEqual([]);
    // Off to the side.
    expect(segments([box(120, 10, 140, 30)], clip)).toEqual([]);
  });

  it('OVL-07: probes the middle of the visible text', () => {
    expect(probe(box(10, 10, 30, 30))).toEqual({ x: 20, y: 20 });
  });

  it('TIM-06: a unit is visible when any of its rects meets the clip', () => {
    const clip = box(0, 0, 100, 100);
    expect(anyVisible([box(0, 200, 10, 220), box(0, 90, 10, 110)], clip)).toBe(true);
    expect(anyVisible([box(0, 200, 10, 220)], clip)).toBe(false);
    expect(anyVisible([], clip)).toBe(false);
  });
});
