import type { Page, Worker } from '@playwright/test';
import type { AdapterInfo } from '../../src/content/test-hook';
import { SAMPLE, SAMPLE_LINES } from '../fixtures/sample';
import { expect } from './fixtures';
import { topHook } from './sites';

/** The editor fixtures built from tests/fixtures/sample.ts, shared by the editor specs. */

export const OBJECT = String.fromCharCode(0xfffc);
const chipLine = `${SAMPLE.mention.before}${OBJECT}${SAMPLE.mention.after}`;
/** The model text: the no-break space is a space (TXT-02). */
const model = (lines: readonly string[]) => lines.map((l) => l.replace(/\u00a0/g, ' '));

export interface EditorCase {
  fixture: string;
  selector: string;
  quirk: string;
  /** The paragraphs Nib should read. */
  lines: string[];
  /** The mention is a chip (one opaque character), not text. */
  chip: boolean;
}

/** Editors whose mention is a chip, and those (X, CKEditor without its plugin) where it is text. */
export const EDITORS: EditorCase[] = [
  {
    fixture: 'lexical',
    selector: '#lexical',
    quirk: 'lexical',
    chip: true,
    lines: model([SAMPLE.first, SAMPLE.second, chipLine, SAMPLE.rtl]),
  },
  {
    fixture: 'quill',
    selector: '#quill',
    quirk: 'quill',
    chip: true,
    lines: model([SAMPLE.first, SAMPLE.second, chipLine, SAMPLE.rtl]),
  },
  {
    fixture: 'slate',
    selector: '#slate',
    quirk: 'slate',
    chip: true,
    lines: model([SAMPLE.first, SAMPLE.second, chipLine, SAMPLE.rtl]),
  },
  {
    fixture: 'draft',
    selector: '.public-DraftEditor-content',
    quirk: 'draft',
    chip: false,
    lines: model(SAMPLE_LINES),
  },
  {
    fixture: 'ckeditor5',
    selector: '.ck-editor__editable',
    quirk: 'ckeditor5',
    chip: false,
    lines: model(SAMPLE_LINES),
  },
];

/** Focus the editor and return its adapter. */
export async function editorAdapter(
  page: Page,
  serviceWorker: Worker,
  selector: string,
): Promise<AdapterInfo> {
  await page.locator(selector).click();
  let found: AdapterInfo | null = null;
  await expect
    .poll(async () => {
      found = await topHook<AdapterInfo | null>(serviceWorker, page, 'find', selector);
      return found !== null;
    })
    .toBe(true);
  return found as unknown as AdapterInfo;
}
