import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type MaskKind, maskSpans, touchesMask } from '../../../src/core/mask';

/** The masked parts of `text`, as [kind, text]. */
function masked(text: string): [MaskKind, string][] {
  return maskSpans(text).map((m) => [m.kind, text.slice(m.start, m.end)]);
}

describe('maskSpans (TXT-11)', () => {
  it('TXT-11: URLs, without trailing punctuation, keeping parentheses that belong to them', () => {
    expect(
      masked(
        'See https://example.com/a?b=1. Also (www.x.org/page), https://en.wikipedia.org/wiki/Foo_(bar)! and mailto:ann@x.org',
      ),
    ).toEqual([
      ['url', 'https://example.com/a?b=1'],
      ['url', 'www.x.org/page'],
      ['url', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
      ['url', 'mailto:ann@x.org'],
    ]);
  });

  it('TXT-11: emails are emails, not mentions; mentions and hashtags are their own', () => {
    expect(
      masked('Mail ann.lee@example.co.uk or ping @sam_k about #launch2026 and #1 item.'),
    ).toEqual([
      ['email', 'ann.lee@example.co.uk'],
      ['mention', '@sam_k'],
      ['hashtag', '#launch2026'],
    ]);
    // A markdown heading and an HTML entity are not hashtags.
    expect(masked('# Title\nA &#39; here')).toEqual([]);
  });

  it('TXT-11: inline code and fenced code blocks, closed or not', () => {
    expect(masked('Run `npm ci` then ``a ` b`` now')).toEqual([
      ['code', '`npm ci`'],
      ['code', '``a ` b``'],
    ]);
    const fenced = 'Before\n```ts\nconst teh = 1;\n```\nAfter';
    expect(masked(fenced)).toEqual([['fence', '```ts\nconst teh = 1;\n```']]);
    expect(masked('Text\n~~~\nopen fence runs to the end')).toEqual([
      ['fence', '~~~\nopen fence runs to the end'],
    ]);
  });

  it('TXT-11: markdown link targets are masked; the link text is still prose', () => {
    expect(masked('Read [the gude](https://x.org/a_(b) "Title") and ![pic](img/a.png).')).toEqual([
      ['link', '(https://x.org/a_(b) "Title")'],
      ['link', '(img/a.png)'],
    ]);
    expect(masked('[docs]: https://example.com/docs')).toEqual([
      ['link', '[docs]: https://example.com/docs'],
    ]);
  });

  it('TXT-11: placeholders in their usual forms', () => {
    expect(
      masked(
        'Hi {name}, your {{order_id}} for ${total} at %DATE% in [[Room]] or <<slot>> [COMPANY NAME].',
      ),
    ).toEqual([
      ['placeholder', '{name}'],
      ['placeholder', '{{order_id}}'],
      ['placeholder', '${total}'],
      ['placeholder', '%DATE%'],
      ['placeholder', '[[Room]]'],
      ['placeholder', '<<slot>>'],
      ['placeholder', '[COMPANY NAME]'],
    ]);
  });

  it('TXT-11: file paths, Unix and Windows, and file names', () => {
    expect(
      masked(
        'Edit src/core/mask.ts, ~/notes.md, ./run.sh and /usr/bin/env; open C:\\Users\\ann\\file.txt or notes.md.',
      ),
    ).toEqual([
      ['path', 'src/core/mask.ts'],
      ['path', '~/notes.md'],
      ['path', './run.sh'],
      ['path', '/usr/bin/env'],
      ['path', 'C:\\Users\\ann\\file.txt'],
      ['path', 'notes.md'],
    ]);
  });

  it('TXT-11, SITE-CL-02: XML-like tags in a prompt are masked; the words between them are not', () => {
    expect(masked('<instructions>\nBe brief.\n</instructions> <doc id="1"/>')).toEqual([
      ['tag', '<instructions>'],
      ['tag', '</instructions>'],
      ['tag', '<doc id="1"/>'],
    ]);
    // Comparisons are not tags.
    expect(masked('if a < b and c > d')).toEqual([]);
  });

  it('plain prose has nothing masked', () => {
    expect(maskSpans('I has a apple. Their going to the park at 5 pm.')).toEqual([]);
  });

  it('property: masks are sorted, in bounds and never overlap', () => {
    const part = fc.constantFrom(
      'word ',
      'https://x.org/a(b). ',
      'a@b.io ',
      '@sam ',
      '#tag ',
      '`code` ',
      '```\nx\n```\n',
      '{x} ',
      '<t> ',
      'a/b/c.ts ',
      '[t](u) ',
      '. ',
      '\n',
    );
    fc.assert(
      fc.property(fc.array(part, { maxLength: 15 }), (parts) => {
        const text = parts.join('');
        const masks = maskSpans(text);
        let last = 0;
        for (const mask of masks) {
          expect(mask.start).toBeGreaterThanOrEqual(last);
          expect(mask.end).toBeGreaterThan(mask.start);
          expect(mask.end).toBeLessThanOrEqual(text.length);
          last = mask.end;
        }
      }),
    );
  });
});

describe('touchesMask', () => {
  const text = 'Visit https://x.org today';
  const masks = maskSpans(text);

  it('TXT-11: an issue overlapping a masked span touches it; one beside it does not', () => {
    expect(touchesMask(masks, text.indexOf('x.org'), text.indexOf('x.org') + 5)).toBe(true);
    expect(touchesMask(masks, 0, 5)).toBe(false);
    expect(touchesMask(masks, text.indexOf('today'), text.length)).toBe(false);
    // Spanning the edge counts.
    expect(touchesMask(masks, 0, 8)).toBe(true);
  });

  it('an empty span (an insertion) touches only when strictly inside', () => {
    const start = text.indexOf('https');
    expect(touchesMask(masks, start, start)).toBe(false);
    expect(touchesMask(masks, start + 3, start + 3)).toBe(true);
  });
});
