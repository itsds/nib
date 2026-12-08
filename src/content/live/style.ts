/**
 * Underline colours (docs/PLAN.md task 3.7): red for correctness, blue for
 * clarity and word choice, violet for tone. Each has a shade for light
 * backgrounds and one for dark ones, picked from the field's own background,
 * so an underline keeps at least 3:1 contrast on any site (OVL-10, WCAG
 * non-text contrast). Pure: the overlay reads the background colour.
 */

export type Kind = 'correctness' | 'clarity' | 'tone';
export type Tone = 'light' | 'dark';

export const PALETTE: Readonly<Record<Tone, Readonly<Record<Kind, string>>>> = {
  light: { correctness: '#d93025', clarity: '#1a73e8', tone: '#8e24aa' },
  dark: { correctness: '#f28b82', clarity: '#8ab4f8', tone: '#d7aefb' },
};

/** WCAG's minimum contrast for graphics such as an underline. */
export const MIN_CONTRAST = 3;

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** A computed CSS colour (`rgb()`, `rgba()`, `transparent`) or a hex colour; null if unknown. */
export function parseColor(css: string): Rgba | null {
  const value = css.trim().toLowerCase();
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{6})$/.exec(value);
  if (hex) {
    const n = Number.parseInt(hex[1] as string, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(value);
  if (!fn) return null;
  const parts = (fn[1] as string)
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const [r, g, b, a = 1] = parts as [number, number, number, number?];
  return { r, g, b, a };
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance({ r, g, b }: Rgba): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

/** Dark text would read better on it: a light background. */
export function toneOf(background: Rgba): Tone {
  return contrast(background, BLACK) >= contrast(background, WHITE) ? 'light' : 'dark';
}

/**
 * The field's background tone from the background colours of the field and
 * its ancestors, innermost first: the first one that mostly covers decides.
 * With none, the page's colour scheme does.
 */
export function backgroundTone(colors: Iterable<string>, darkCanvas: boolean): Tone {
  for (const css of colors) {
    const color = parseColor(css);
    if (color && color.a >= 0.5) return toneOf(color);
  }
  return darkCanvas ? 'dark' : 'light';
}

export function colorOf(kind: Kind, tone: Tone): string {
  return PALETTE[tone][kind];
}
