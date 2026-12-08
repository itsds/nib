import { type IndexMap, IndexMapBuilder, type OffsetMap, composeMaps } from './indexmap';
import { graphemeSegments } from './segment';

/**
 * From the text Nib reads in an editor (DOM text) to the text the model sees
 * (model text), and the folded form used to compare the two (docs/PLAN.md
 * task 2.2). Pure, no DOM. Every step keeps an exact offset map, so an offset
 * in the model text always leads back to the right place on the page.
 *
 * Model text:
 * - nbsp, narrow nbsp, thin and other special spaces, and tabs become a
 *   normal space, one for one (TXT-02, TXT-22);
 * - zero-width characters, soft hyphens and bidi controls are left out; they
 *   stay on the page (TXT-03, TXT-14);
 * - text is composed (NFC), one grapheme at a time (TXT-06).
 *
 * Curly quotes, dashes and the ellipsis character stay as you typed them
 * (TXT-05). `foldForCompare` straightens them only for comparing.
 */

/** Stands for one opaque thing in the text: a mention chip, an image, an attachment (FLD-16, TXT-20). */
export const OBJECT_CHAR = '\ufffc';

/** Spaces shown as a normal space: nbsp, the U+2000 block, narrow nbsp, math space, ideographic space, tab. */
const SPECIAL_SPACE = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/;
/** Always invisible: zero-width space, word joiner, BOM, soft hyphen, bidi marks and controls. */
const INVISIBLE = /[\u200b\u2060\ufeff\u00ad\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/;
/** Zero-width (non-)joiners: meaningful in emoji sequences and some scripts, junk in Latin text. */
const JOINER = /[\u200c\u200d]/;
/** Neighbours next to which a joiner does nothing. */
const PLAIN_NEIGHBOUR = /[\p{Script=Latin}\p{N}\p{P}\p{Zs}\s]/u;

export interface Normalized {
  /** The model text. */
  text: string;
  /** DOM text (source) ↔ model text (target). */
  map: OffsetMap;
}

function codePointBefore(text: string, at: number): string {
  if (at <= 0) return '';
  const low = text.charCodeAt(at - 1);
  if (low >= 0xdc00 && low <= 0xdfff && at >= 2) return text.slice(at - 2, at);
  return text.charAt(at - 1);
}

function codePointAt(text: string, at: number): string {
  const cp = text.codePointAt(at);
  return cp === undefined ? '' : String.fromCodePoint(cp);
}

/** A joiner with plain text (or nothing) on both sides does nothing visible. */
function isStrayJoiner(text: string, at: number): boolean {
  const prev = codePointBefore(text, at);
  const next = codePointAt(text, at + 1);
  const plain = (ch: string) => ch === '' || PLAIN_NEIGHBOUR.test(ch);
  return plain(prev) && plain(next);
}

/** Step 1: special spaces and invisible characters. */
function cleanChars(text: string): IndexMap {
  const builder = new IndexMapBuilder(text);
  let run = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    let replacement: string | null = null;
    if (SPECIAL_SPACE.test(ch)) replacement = ' ';
    else if (INVISIBLE.test(ch)) replacement = '';
    else if (JOINER.test(ch) && isStrayJoiner(text, i)) replacement = '';
    if (replacement === null) {
      run += 1;
      continue;
    }
    builder.keep(run);
    run = 0;
    builder.replace(1, replacement);
  }
  return builder.keep(run).build();
}

/** Step 2: NFC, one grapheme cluster at a time, so offsets map to cluster edges. */
function compose(text: string): IndexMap {
  const builder = new IndexMapBuilder(text);
  if (text.normalize('NFC') === text) return builder.build();
  for (const { segment } of graphemeSegments(text)) {
    const composed = segment.normalize('NFC');
    if (composed === segment) builder.keep(segment.length);
    else builder.replace(segment.length, composed);
  }
  return builder.build();
}

/** DOM text → model text, with its offset map. */
export function normalizeText(domText: string): Normalized {
  const cleaned = cleanChars(domText);
  const composed = compose(cleaned.target);
  return { text: composed.target, map: composeMaps(cleaned, composed) };
}

const FOLD: Readonly<Record<string, string>> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  '′': "'",
  ʼ: "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '‟': '"',
  '″': '"',
  '«': '"',
  '»': '"',
  '‐': '-',
  '‑': '-',
  '‒': '-',
  '–': '-',
  '—': '-',
  '―': '-',
  '−': '-',
  '…': '...',
};

/**
 * The form two texts are compared in (TXT-05): straight quotes, plain
 * hyphens, three dots, and one space for any run of whitespace. Case and
 * everything else stay as they are.
 */
export function foldForCompare(text: string): IndexMap {
  const builder = new IndexMapBuilder(text);
  let run = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    const folded = FOLD[ch];
    if (folded !== undefined) {
      builder.keep(run).replace(1, folded);
      run = 0;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /\s/.test(text.charAt(end))) end += 1;
      if (end - i > 1 || ch !== ' ') {
        builder.keep(run).replace(end - i, ' ');
        run = 0;
      } else {
        run += 1;
      }
      i = end;
      continue;
    }
    run += 1;
    i += 1;
  }
  return builder.keep(run).build();
}

/**
 * One character in its compare form: a straight quote, a plain hyphen or a
 * normal space. Characters that fold to more than one (the ellipsis) stay.
 */
export function foldChar(ch: string): string {
  if (SPECIAL_SPACE.test(ch)) return ' ';
  const folded = FOLD[ch];
  return folded?.length === 1 ? folded : ch;
}

/** `foldForCompare` as a plain string. */
export function folded(text: string): string {
  return foldForCompare(text).target;
}
