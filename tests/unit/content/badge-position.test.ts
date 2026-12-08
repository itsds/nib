import { describe, expect, it } from 'vitest';
import {
  BADGE_INSET,
  badgeCandidates,
  chooseBadgeSpot,
  panelPlacement,
} from '../../../src/content/badge-position';

const viewport = { width: 1280, height: 800 };
const field = { left: 100, top: 100, right: 600, bottom: 300 };
const SIZE = 22;

describe('badge placement', () => {
  it('OVL-19: the Badge sits in the bottom-right corner when nothing is there', () => {
    expect(chooseBadgeSpot(field, SIZE, viewport, () => true)).toEqual({
      x: 600 - SIZE - BADGE_INSET,
      y: 300 - SIZE - BADGE_INSET,
      corner: 'bottom-right',
    });
  });

  it('OVL-19: a site button in the bottom-right corner moves the Badge to the next free corner', () => {
    const sendButton = { left: 540, top: 250, right: 600, bottom: 300 };
    const free = (x: number, y: number) =>
      !(
        x >= sendButton.left &&
        x <= sendButton.right &&
        y >= sendButton.top &&
        y <= sendButton.bottom
      );
    expect(chooseBadgeSpot(field, SIZE, viewport, free)?.corner).toBe('top-right');
  });

  it('OVL-19: when every corner is taken, there is no Badge', () => {
    expect(chooseBadgeSpot(field, SIZE, viewport, () => false)).toBeNull();
  });

  it('a field off-screen gets no Badge', () => {
    expect(
      chooseBadgeSpot(
        { left: 100, top: 900, right: 600, bottom: 1000 },
        SIZE,
        viewport,
        () => true,
      ),
    ).toBeNull();
  });

  it('a one-line field gets the Badge centred on its right edge', () => {
    const input = { left: 100, top: 100, right: 400, bottom: 126 };
    const [first] = badgeCandidates(input, SIZE);
    expect(first).toEqual({ x: 400 - SIZE - BADGE_INSET, y: 102, corner: 'right' });
  });
});

describe('panel placement', () => {
  it('goes below the field when there is room', () => {
    expect(panelPlacement({ left: 100, top: 100, right: 600, bottom: 200 }, viewport)).toEqual({
      left: 100,
      top: 208,
      maxHeight: 800 - 200 - 16,
    });
  });

  it('goes above a field near the bottom of the window', () => {
    const place = panelPlacement({ left: 100, top: 600, right: 600, bottom: 760 }, viewport);
    expect(place).toMatchObject({ left: 100, bottom: 800 - 600 + 8 });
    expect(place.top).toBeUndefined();
  });

  it('a field that fills the window, or no field, puts the panel at the top right', () => {
    expect(panelPlacement({ left: 0, top: 10, right: 1280, bottom: 790 }, viewport)).toEqual({
      left: 1280 - 460 - 8,
      top: 8,
      maxHeight: 784,
    });
    expect(panelPlacement(null, viewport)).toMatchObject({ top: 8 });
  });

  it('stays inside a narrow window', () => {
    const place = panelPlacement(
      { left: 300, top: 100, right: 400, bottom: 120 },
      { width: 360, height: 640 },
    );
    expect(place.left).toBe(8);
  });
});
