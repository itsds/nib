import { OBJECT_CHAR, foldChar } from './normalize';
import { isGraphemeEdge } from './segment';

/**
 * The smallest change that turns a span of text into its replacement
 * (docs/PLAN.md task 2.7). Pure, no DOM.
 *
 * The common prefix and suffix are trimmed away, so only the characters that
 * really change are touched. In an editor this keeps bold, links and other
 * formatting around a fix (APL-04) and leaves the whitespace around it exactly
 * as it was (APL-07). Both ends of the edit sit on grapheme edges, in the text
 * before and after, so an emoji or an accented letter is never cut (TXT-04).
 *
 * Quotes, dashes and special spaces compare in their folded form, so a fix
 * that the model wrote with straight quotes keeps the curly ones you typed
 * (TXT-05). A change that is only about those characters still applies.
 *
 * A deletion of words also takes one adjacent space, so it never leaves a
 * double space, a space before punctuation or a space at the start or end of
 * a line (APL-06). An edit that would change or remove an opaque island (a
 * mention chip, U+FFFC) is refused (APL-05).
 */

export interface TextEdit {
  /** Offsets in the text the edit applies to. */
  start: number;
  end: number;
  /** What replaces `text.slice(start, end)`. */
  text: string;
}

export type EditFailure = 'unchanged' | 'island';
export type EditResult = { ok: true; edit: TextEdit } | { ok: false; reason: EditFailure };

export interface EditOptions {
  /** Take one adjacent space with a deleted word (APL-06). Default true. */
  tidySpaces?: boolean;
}

/** Whitespace on a line: anything but a line break. */
const SPACE = /^[^\S\n]$/;
/** Punctuation that sits against the word before it. */
const CLOSING = /^[.,;:!?)\]}”’»…]$/;

function same(a: string, b: string, loose: boolean): boolean {
  return a === b || (loose && foldChar(a) === foldChar(b));
}

/** `text` with `edit` applied. */
export function applyEdit(text: string, edit: TextEdit): string {
  return text.slice(0, edit.start) + edit.text + text.slice(edit.end);
}

function trim(
  text: string,
  start: number,
  end: number,
  replacement: string,
  loose: boolean,
): TextEdit {
  const original = text.slice(start, end);
  const max = Math.min(original.length, replacement.length);
  let prefix = 0;
  while (prefix < max && same(original.charAt(prefix), replacement.charAt(prefix), loose)) {
    prefix += 1;
  }
  let suffix = 0;
  const at = (s: string, back: number) => s.charAt(s.length - 1 - back);
  while (suffix < max - prefix && same(at(original, suffix), at(replacement, suffix), loose)) {
    suffix += 1;
  }
  // Both ends on grapheme edges, before and after the edit.
  for (;;) {
    const edit = {
      start: start + prefix,
      end: end - suffix,
      text: replacement.slice(prefix, replacement.length - suffix),
    };
    const after = applyEdit(text, edit);
    const insertEnd = edit.start + edit.text.length;
    if (prefix > 0 && !(isGraphemeEdge(text, edit.start) && isGraphemeEdge(after, edit.start))) {
      prefix -= 1;
    } else if (
      suffix > 0 &&
      !(isGraphemeEdge(text, edit.end) && isGraphemeEdge(after, insertEnd))
    ) {
      suffix -= 1;
    } else {
      return edit;
    }
  }
}

/** APL-06: a deleted word takes one space with it. */
function tidy(text: string, edit: TextEdit): TextEdit {
  if (edit.text || !/\S/.test(text.slice(edit.start, edit.end))) return edit;
  const before = text.charAt(edit.start - 1);
  const after = text.charAt(edit.end);
  const lineEdge = (ch: string) => ch === '' || ch === '\n';
  if (SPACE.test(before) && (SPACE.test(after) || lineEdge(after) || CLOSING.test(after))) {
    return { ...edit, start: edit.start - 1 };
  }
  if (lineEdge(before) && SPACE.test(after)) return { ...edit, end: edit.end + 1 };
  return edit;
}

/**
 * The smallest edit that turns `text.slice(start, end)` into `replacement`.
 * `start` and `end` are expected on grapheme edges, as `anchor` returns them.
 */
export function minimalEdit(
  text: string,
  start: number,
  end: number,
  replacement: string,
  { tidySpaces = true }: EditOptions = {},
): EditResult {
  let edit = trim(text, start, end, replacement, true);
  if (edit.start === edit.end && !edit.text) {
    // Equal once folded: a change of quotes or dashes only, or none at all.
    edit = trim(text, start, end, replacement, false);
    if (edit.start === edit.end && !edit.text) return { ok: false, reason: 'unchanged' };
  }
  if (tidySpaces) edit = tidy(text, edit);
  if (text.slice(edit.start, edit.end).includes(OBJECT_CHAR) || edit.text.includes(OBJECT_CHAR)) {
    return { ok: false, reason: 'island' };
  }
  return { ok: true, edit };
}
