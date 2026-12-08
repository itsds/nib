// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ContentEditableAdapter } from '../../../src/content/adapters/contenteditable';
import { TextareaAdapter } from '../../../src/content/adapters/textarea';
import { applyEdit, minimalEdit } from '../../../src/core/minimal-edit';
import { folded } from '../../../src/core/normalize';
import { editable, nativeEditable, nativeTextarea, textarea } from '../../helpers/fake-editing';

/**
 * Applier v2 property tests (docs/PLAN.md task 2.11, Phase 2 tests): "no
 * text loss". For any field text, split across any formatting, any span and
 * any replacement, an edit through an adapter either lands exactly (the
 * text outside the edit is untouched, and the result equals the intended
 * full replacement) or leaves the field exactly as it was. Never partial.
 */

const options = { mirrorHost: () => document.body };

/** Field text: words, punctuation, emoji, RTL, combining marks, curly quotes and special spaces. */
const PIECES = [
  'the',
  'cat',
  'a',
  'apple',
  ' ',
  ' ',
  '.',
  ',',
  '🙂',
  '👍🏽',
  'שלום',
  'cafe\u0301',
  'They’re',
  '“hi”',
  '\u00a0',
  '\u200b',
];
/** What a model writes: model text never holds special spaces or invisible characters. */
const REPLACEMENT_PIECES = [
  'the',
  'an',
  'apple',
  ' ',
  '.',
  '!',
  '🙂',
  'They’re',
  "They're",
  '"hi"',
  'é',
];

const text = (pieces: readonly string[], max: number) =>
  fc.array(fc.constantFrom(...pieces), { maxLength: max }).map((list) => list.join(''));

const runs = fc.array(
  fc.record({ text: text(PIECES, 5), wrap: fc.constantFrom(null, 'b', 'i', 'a', 'span') }),
  { minLength: 1, maxLength: 5 },
);

/** A one-paragraph editor whose text is split across inline formatting. */
function richField(list: { text: string; wrap: string | null }[]): HTMLElement {
  const host = editable('');
  const p = document.createElement('p');
  for (const run of list) {
    if (!run.text) continue;
    if (!run.wrap) {
      p.append(run.text);
      continue;
    }
    const el = document.createElement(run.wrap);
    el.textContent = run.text;
    p.append(el);
  }
  host.append(p);
  return host;
}

function spanOf(length: number, a: number, b: number): [number, number] {
  const start = length ? a % (length + 1) : 0;
  const end = start + (length - start ? b % (length - start + 1) : 0);
  return [start, end];
}

describe('no text loss (task 2.11)', () => {
  it('property: a contenteditable edit lands exactly or not at all, across any formatting', async () => {
    await fc.assert(
      fc.asyncProperty(
        runs,
        fc.nat(),
        fc.nat(),
        text(REPLACEMENT_PIECES, 4),
        fc.boolean(),
        async (list, a, b, replacement, tidySpaces) => {
          const host = richField(list);
          nativeEditable(host);
          const adapter = new ContentEditableAdapter(host, options);
          const before = adapter.getText().text;
          const [start, end] = spanOf(before.length, a, b);
          const result = await adapter.replace(start, end, replacement, { tidySpaces });
          const after = adapter.getText().text;
          const minimal = minimalEdit(before, start, end, replacement, { tidySpaces });
          if (result.status === 'applied') {
            expect(minimal.ok).toBe(true);
            if (minimal.ok) expect(after).toBe(applyEdit(before, minimal.edit));
            // Without space tidying, the result is the full replacement (quotes may stay curly).
            if (!tidySpaces) {
              expect(folded(after)).toBe(
                folded(before.slice(0, start) + replacement + before.slice(end)),
              );
            }
          } else {
            expect(['unchanged', 'unsupported']).toContain(result.status);
            expect(after).toBe(before);
          }
          host.remove();
        },
      ),
      { numRuns: 60 },
    );
  }, 60_000);

  it('property: a textarea edit lands exactly, line breaks and all', async () => {
    await fc.assert(
      fc.asyncProperty(
        text([...PIECES, '\n'], 12),
        fc.nat(),
        fc.nat(),
        text(REPLACEMENT_PIECES, 4),
        async (value, a, b, replacement) => {
          const el = textarea(value);
          nativeTextarea(el);
          const adapter = new TextareaAdapter(el, options);
          const before = adapter.getText().text;
          const [start, end] = spanOf(before.length, a, b);
          const result = await adapter.replace(start, end, replacement, { tidySpaces: false });
          const after = adapter.getText().text;
          if (result.status === 'applied') {
            expect(folded(after)).toBe(
              folded(before.slice(0, start) + replacement + before.slice(end)),
            );
          } else {
            expect(result.status).toBe('unchanged');
            expect(after).toBe(before);
          }
          el.remove();
        },
      ),
      { numRuns: 60 },
    );
  }, 60_000);

  it('property: an editor that mangles every edit is always put back as you see it', async () => {
    await fc.assert(
      fc.asyncProperty(
        runs,
        fc.nat(),
        fc.nat(),
        text(REPLACEMENT_PIECES, 4),
        async (list, a, b, replacement) => {
          const host = richField(list);
          const dom = host.textContent;
          // Every strategy that edits drops a character: undo puts it back.
          nativeEditable(host, (inserted) => inserted.slice(1));
          const adapter = new ContentEditableAdapter(host, options);
          const before = adapter.getText().text;
          const [start, end] = spanOf(before.length, a, b);
          const result = await adapter.replace(start, end, replacement);
          if (result.status === 'applied') {
            // Only a pure deletion, with nothing to drop, can land.
            const minimal = minimalEdit(before, start, end, replacement);
            expect(minimal.ok && minimal.edit.text).toBe('');
          } else {
            // What you see is exactly as it was.
            expect(adapter.getText().text).toBe(before);
            // Where an attempt changed it, undo put the DOM back exactly. A change
            // you can't see (a space the browser collapses) is left alone: the
            // undo step might be yours.
            if ('rollbacks' in result && result.rollbacks > 0) expect(host.textContent).toBe(dom);
          }
          host.remove();
        },
      ),
      { numRuns: 40 },
    );
  }, 60_000);
});
