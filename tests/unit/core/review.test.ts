import { describe, expect, it } from 'vitest';
import {
  checkLength,
  cleanRewrite,
  codeKept,
  codeParts,
  reviewRewrite,
} from '../../../src/core/review';

const SOURCE = 'i has a apple and their going to the park tomorow.';

describe('cleanRewrite', () => {
  it('RWR-07: removes a "Here\'s…:" first line', () => {
    expect(cleanRewrite(SOURCE, "Here's a more polished version:\n\nI have an apple.")).toEqual({
      text: 'I have an apple.',
      cleaned: true,
    });
    expect(cleanRewrite(SOURCE, 'Sure! Here you go:\nI have an apple.').text).toBe(
      'I have an apple.',
    );
    expect(cleanRewrite(SOURCE, 'Sure, here is the rewritten text.\n\nI have an apple.').text).toBe(
      'I have an apple.',
    );
  });

  it('RWR-07: keeps a first line that is part of the message', () => {
    // An answer that starts with "Sure", but is the message itself.
    expect(
      cleanRewrite('yes i can meet', 'Sure, I can meet on Tuesday.\n\nBest, Sam').cleaned,
    ).toBe(false);
    // A colon line that doesn't talk about the rewrite.
    expect(cleanRewrite('agenda below:\n- a', "Here's the agenda:\n- A").cleaned).toBe(false);
    // Your own text starts with a line like that.
    expect(
      cleanRewrite("Here's the revised version:\nfoo", "Here's the revised version:\nFoo.").cleaned,
    ).toBe(false);
    // Nothing after it.
    expect(cleanRewrite(SOURCE, "Here's the revised version:\n").cleaned).toBe(false);
    // A preface line must end with a colon or stand alone.
    expect(cleanRewrite(SOURCE, "Here's the revised version\nI have an apple.").cleaned).toBe(
      false,
    );
    // Too long to be a preface.
    expect(cleanRewrite(SOURCE, `Here is the revised ${'x'.repeat(200)}:\nI have.`).cleaned).toBe(
      false,
    );
  });

  it('RWR-07: removes code fences and quotes around the whole output', () => {
    expect(cleanRewrite(SOURCE, '```text\nI have an apple.\n```').text).toBe('I have an apple.');
    expect(cleanRewrite(SOURCE, '"I have an apple."').text).toBe('I have an apple.');
    expect(cleanRewrite(SOURCE, '“I have an apple.”').text).toBe('I have an apple.');
    expect(
      cleanRewrite(SOURCE, 'Here\'s the improved version:\n\n```\n"I have an apple."\n```').text,
    ).toBe('I have an apple.');
  });

  it('RWR-07: keeps quotes and fences that belong to the text', () => {
    expect(cleanRewrite('"quoted" she said', '"Quoted," she said').cleaned).toBe(false);
    expect(cleanRewrite('"all quoted"', '"All quoted."').cleaned).toBe(false);
    expect(cleanRewrite('```\ncode\n```', '```\ncode\n```').cleaned).toBe(false);
    expect(cleanRewrite(SOURCE, "'tis the season, isn't it'").cleaned).toBe(false);
  });

  it('keeps the whitespace around your text and drops what the model added', () => {
    expect(cleanRewrite('  hi there\n', '\n\nHi there.\n\n')).toEqual({
      text: '  Hi there.\n',
      cleaned: false,
    });
    expect(cleanRewrite('x', '   ')).toEqual({ text: '', cleaned: false });
  });
});

describe('checkLength', () => {
  it('RWR-06: warns below 30% or above 300% of your text', () => {
    expect(checkLength(SOURCE, 'Apple.', 'polish')).toBe('short');
    expect(checkLength(SOURCE, SOURCE.repeat(4), 'polish')).toBe('long');
    expect(checkLength(SOURCE, SOURCE, 'polish')).toBeNull();
  });

  it('RWR-06: skips custom instructions and very short texts', () => {
    expect(checkLength(SOURCE, 'Apple.', 'custom')).toBeNull();
    expect(checkLength('thx', 'Thank you so much for this!', 'friendly')).toBeNull();
  });
});

describe('code', () => {
  it('RWR-08: finds fenced blocks and inline code', () => {
    expect(codeParts('Run `npm test` then:\n```sh\nnpm run build  \n```\nok')).toEqual([
      'npm run build',
      '`npm test`',
    ]);
    expect(codeParts('```\n\n```')).toEqual([]);
  });

  it('RWR-08: checks that code came back verbatim', () => {
    const source = 'fix this: `let x = 1`\n```js\nconst y = 2;\n```';
    expect(codeKept(source, 'Fix this: `let x = 1`\n```js\nconst y = 2;\n```')).toBe(true);
    expect(codeKept(source, 'Fix this: `let x = 2`\n```js\nconst y = 2;\n```')).toBe(false);
    expect(codeKept(source, 'Fix this: `let x = 1`\n```js\nconst y = 3;\n```')).toBe(false);
  });
});

describe('reviewRewrite', () => {
  it('cleans the output and keeps the raw text for "Show raw"', () => {
    const raw =
      "Here's a polished version:\n\nI have an apple and they're going to the park tomorrow.";
    const review = reviewRewrite({ source: SOURCE, raw, mode: 'polish', stopReason: 'end_turn' });
    expect(review).toEqual({
      text: "I have an apple and they're going to the park tomorrow.",
      raw,
      cleaned: true,
      warnings: [],
    });
  });

  it('RWR-05, RWR-06, RWR-08: collects every warning', () => {
    const source = 'Pay $40 by May 3 with `code`, then send the receipt to ann@example.com please.';
    const review = reviewRewrite({
      source,
      raw: 'Pay $45.',
      mode: 'polish',
      stopReason: 'end_turn',
    });
    expect(review.warnings).toEqual([
      { kind: 'facts', missing: ['ann@example.com', '$40', 'May 3'], added: ['$45'] },
      { kind: 'length', direction: 'short' },
      { kind: 'code' },
    ]);
  });

  it('RWR-13: a cut-off output is only marked incomplete', () => {
    const review = reviewRewrite({
      source: SOURCE,
      raw: 'I have',
      mode: 'polish',
      stopReason: 'max_tokens',
    });
    expect(review.warnings).toEqual([{ kind: 'incomplete' }]);
  });

  it('RWR-12: an empty output has no warnings (the panel says it could not rewrite)', () => {
    expect(
      reviewRewrite({ source: SOURCE, raw: '  ', mode: 'polish', stopReason: 'end_turn' }),
    ).toEqual({ text: '', raw: '  ', cleaned: false, warnings: [] });
  });
});
