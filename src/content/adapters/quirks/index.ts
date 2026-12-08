import { ckeditor5 } from './ckeditor5';
import { draft } from './draft';
import { gmail } from './gmail';
import { lexical } from './lexical';
import { outlook } from './outlook';
import { prosemirror } from './prosemirror';
import type { Quirk } from './quirk';
import { quill } from './quill';
import { slate } from './slate';
import { tinymce } from './tinymce';

export type { Quirk } from './quirk';

/** Editor libraries first (they have DOM signatures), then sites. */
export const QUIRKS: readonly Quirk[] = [
  prosemirror,
  lexical,
  quill,
  draft,
  slate,
  tinymce,
  ckeditor5,
  gmail,
  outlook,
];

/** The quirk for a contenteditable host, if one matches. */
export function quirkFor(host: HTMLElement): Quirk | null {
  return QUIRKS.find((quirk) => quirk.matches(host)) ?? null;
}
