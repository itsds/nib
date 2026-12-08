import { describe, expect, it } from 'vitest';
import {
  MIN_CONTRAST,
  PALETTE,
  backgroundTone,
  colorOf,
  contrast,
  parseColor,
  toneOf,
} from '../../../src/content/live/style';

const hex = (css: string) => parseColor(css) as NonNullable<ReturnType<typeof parseColor>>;

describe('underline colours', () => {
  it('parses computed colours', () => {
    expect(parseColor('rgb(18, 18, 18)')).toEqual({ r: 18, g: 18, b: 18, a: 1 });
    expect(parseColor('rgba(0, 0, 0, 0)')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColor('rgb(10 20 30 / 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('transparent')?.a).toBe(0);
    expect(parseColor('#1A73E8')).toEqual({ r: 26, g: 115, b: 232, a: 1 });
    expect(parseColor('color(srgb 1 0 0)')).toBeNull();
    expect(parseColor('rgb(1, 2)')).toBeNull();
    expect(parseColor('rgb(a, b, c)')).toBeNull();
  });

  it('OVL-10: every colour keeps 3:1 contrast on the backgrounds its shade is for', () => {
    const light = ['#ffffff', '#f8f9fa', '#fff8e1', '#e8f0fe', '#f1f3f4'];
    const dark = ['#121212', '#000000', '#1e1e1e', '#202124', '#263238'];
    for (const kind of ['correctness', 'clarity', 'tone'] as const) {
      for (const bg of light) {
        expect(toneOf(hex(bg))).toBe('light');
        expect(
          contrast(hex(PALETTE.light[kind]), hex(bg)),
          `${kind} on ${bg}`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
      for (const bg of dark) {
        expect(toneOf(hex(bg))).toBe('dark');
        expect(
          contrast(hex(PALETTE.dark[kind]), hex(bg)),
          `${kind} on ${bg}`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
    }
    expect(colorOf('tone', 'dark')).toBe(PALETTE.dark.tone);
  });

  it('picks the tone from the innermost background that covers, else the page scheme', () => {
    expect(
      backgroundTone(['rgba(0, 0, 0, 0)', 'rgb(18, 18, 18)', 'rgb(255, 255, 255)'], false),
    ).toBe('dark');
    expect(backgroundTone(['rgba(255, 255, 255, 0.2)', 'rgb(255, 255, 255)'], true)).toBe('light');
    expect(backgroundTone(['rgba(0, 0, 0, 0)'], true)).toBe('dark');
    expect(backgroundTone([], false)).toBe('light');
  });
});
