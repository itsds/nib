import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_EXPLANATION_WORDS,
  NO_FILTER,
  type PipelineOptions,
  type RawIssue,
  byPriority,
  issueKey,
  keepsCategory,
  matchQuoteStyle,
  runPipeline,
  toDictionary,
  toLiveIssues,
  touchesDictionary,
  wordsAfter,
  wordsBefore,
} from '../../../src/core/issues';
import { MAX_ISSUES_PER_PARAGRAPH } from '../../../src/shared/constants';
import type { LiveIssue } from '../../../src/shared/messages';
import { CATEGORIES } from '../../../src/shared/settings';

const RAW: RawIssue = {
  original: 'Their',
  replacements: ["They're", 'They are'],
  context_before: '',
  context_after: 'going to',
  category: 'grammar',
  explanation: 'Use "they are" here.',
  confidence: 'high',
};

describe('context words', () => {
  it('takes up to three words on each side, with their spaces', () => {
    const text = 'one two three four five six seven';
    const at = text.indexOf('five');
    expect(wordsBefore(text, at)).toBe('two three four ');
    expect(wordsAfter(text, at + 4)).toBe(' six seven');
    expect(wordsBefore(text, 0)).toBe('');
    expect(wordsAfter(text, text.length)).toBe('');
    expect(wordsBefore(text, at, 1)).toBe('four ');
  });
});

describe('issueKey', () => {
  it('USR-02: the same fix in the same words gets the same key, and no text', () => {
    const key = issueKey('I think ', 'teh', ' cat sat', 'the');
    expect(key).toBe(issueKey('I think', 'teh', 'cat sat ', 'the'));
    expect(key).not.toBe(issueKey('I think ', 'teh', ' cat sat', 'tea'));
    expect(key).not.toBe(issueKey('You think ', 'teh', ' cat sat', 'the'));
    expect(key).not.toContain('teh');
    expect(key.length).toBeLessThanOrEqual(64);
  });
});

describe('toLiveIssues', () => {
  it('finds each issue in the unit and gives it offsets, context and a key', () => {
    const text = 'Hello there. Their going to the park.';
    const [issue] = toLiveIssues([RAW], text);
    expect(issue).toMatchObject({
      start: 13,
      end: 18,
      original: 'Their',
      replacements: ["They're", 'They are'],
      contextBefore: 'Hello there. ',
      contextAfter: ' going to the',
    });
    expect(text.slice(issue?.start, issue?.end)).toBe('Their');
    expect(issue?.key).toBe(issueKey('Hello there. ', 'Their', ' going to the', "They're"));
  });

  it('TXT-08: an issue whose text is not there is dropped', () => {
    expect(toLiveIssues([{ ...RAW, original: 'Thier' }], 'Their going home.')).toEqual([]);
  });

  it('TXT-07: an issue the context cannot place is dropped; one it can is kept', () => {
    const text = 'Their cat and Their dog.';
    expect(toLiveIssues([{ ...RAW, context_after: '' }], text)).toEqual([]);
    const [dog] = toLiveIssues([{ ...RAW, context_before: 'and', context_after: 'dog' }], text);
    expect(dog?.start).toBe(text.lastIndexOf('Their'));
  });

  it('an issue without a fix is dropped', () => {
    expect(toLiveIssues([{ ...RAW, replacements: [] }], 'Their going home.')).toEqual([]);
  });
});

const opts = (overrides: Partial<PipelineOptions> = {}): PipelineOptions => ({
  ...NO_FILTER,
  ...overrides,
});

function raw(original: string, overrides: Partial<RawIssue> = {}): RawIssue {
  return {
    original,
    replacements: [`${original}!`],
    context_before: '',
    context_after: '',
    category: 'spelling',
    explanation: 'A mistake.',
    confidence: 'high',
    ...overrides,
  };
}

describe('runPipeline', () => {
  it('TXT-08: an original that is not in the text is dropped and counted', () => {
    const out = runPipeline([raw('Thier')], 'Their going home.', opts());
    expect(out.issues).toEqual([]);
    expect(out.dropped).toEqual({ 'not-found': 1 });
  });

  it('TXT-09: a fix equal to the original, or different only in spacing, is dropped', () => {
    const text = 'I went  to the shop today.';
    const same = raw('went', { replacements: ['went'] });
    const spacing = raw('went  to', { replacements: ['went to', ' went  to '] });
    const out = runPipeline([same, spacing], text, opts());
    expect(out.issues).toEqual([]);
    expect(out.dropped).toEqual({ 'no-fix': 2 });
  });

  it('TXT-09: no-op fixes are removed from the list; real ones stay, at most 3, no repeats', () => {
    const issue = raw('teh', { replacements: ['teh', 'the', 'the', 'tea', 'ten', 'then'] });
    const [out] = runPipeline([issue], 'I saw teh cat.', opts()).issues;
    expect(out?.replacements).toEqual(['the', 'tea', 'ten']);
  });

  it('TXT-05: a fix uses the quote style of the text, unless it is about the quotes', () => {
    const curly = 'I can’t go. Its late.';
    const [a] = runPipeline([raw('Its', { replacements: ["It's"] })], curly, opts()).issues;
    expect(a?.replacements).toEqual(['It’s']);
    const straight = "I can't go. Its late.";
    const [b] = runPipeline([raw('Its', { replacements: ['It’s'] })], straight, opts()).issues;
    expect(b?.replacements).toEqual(["It's"]);
    // About the quotes themselves: the fix is kept as given.
    const quotes = 'He said "hi" and I can’t stay.';
    const [c] = runPipeline(
      [raw('"hi"', { replacements: ['“hi”'], category: 'punctuation' })],
      quotes,
      opts(),
    ).issues;
    expect(c?.replacements).toEqual(['“hi”']);
  });

  it('TXT-05: opening and closing quotes are curled by position', () => {
    expect(matchQuoteStyle('say "yes"', 'say yes', 'I “think” we say yes', 21, 28)).toBe(
      'say “yes”',
    );
    // Text without quotes, or with both styles, keeps the fix as given.
    expect(matchQuoteStyle("it's", 'its', 'its fine', 0, 3)).toBe("it's");
    expect(matchQuoteStyle("it's", 'its', 'it’s and "x" its', 15, 18)).toBe("it's");
  });

  it('TXT-11: an issue touching a URL, code, an email or a mention is dropped', () => {
    const text = 'See https://exampel.com and `cosnt x` or mail bob@exmaple.com and @jonh today.';
    const issues = ['exampel', 'cosnt', 'exmaple', 'jonh'].map((w) => raw(w));
    const out = runPipeline([...issues, raw('today')], text, opts());
    expect(out.issues.map((i) => i.original)).toEqual(['today']);
    expect(out.dropped).toEqual({ masked: 4 });
  });

  it('LLM-03: a dictionary word or phrase is never flagged, in any case', () => {
    const dictionary = toDictionary(['kubernetes', 'Nib Labs', '  ']);
    const text = 'We use Kubernetes at Nib Labs, teh best.';
    const out = runPipeline(
      [
        raw('Kubernetes', { replacements: ['Kubernetis'] }),
        raw('Kubernetes', { replacements: ['kubernetes'] }),
        raw('Nib Labs', { replacements: ['Nib labs'] }),
        raw('teh', { replacements: ['the'] }),
      ],
      text,
      opts({ dictionary }),
    );
    expect(out.issues.map((i) => i.original)).toEqual(['teh']);
    expect(out.dropped.dictionary).toBe(3);
  });

  it('LLM-03: only the words a fix changes count ("teh Kubernetes" is still shown)', () => {
    const dictionary = toDictionary(['Kubernetes']);
    expect(touchesDictionary('teh Kubernetes', 'the Kubernetes', dictionary)).toBe(false);
    expect(touchesDictionary('Kubernetes', 'Kubernetes', dictionary)).toBe(false);
    expect(touchesDictionary('Kubernetes', 'Kubernetis', dictionary)).toBe(true);
    expect(touchesDictionary('anything', 'else', toDictionary([]))).toBe(false);
    // A fix that keeps the word and adds to it is still shown.
    expect(touchesDictionary('Kubernetes', 'Kubernetes cluster', dictionary)).toBe(false);
    const phrase = toDictionary(['nib labs']);
    expect(touchesDictionary('at Nib Labs', 'at Nib Labs,', phrase)).toBe(false);
    expect(touchesDictionary('at Nib Labs', 'at Nib labs', phrase)).toBe(true);
  });

  it('USR-02: a dismissed issue is dropped by its key', () => {
    const text = 'I saw teh cat.';
    const [shown] = runPipeline([raw('teh')], text, opts()).issues;
    const out = runPipeline([raw('teh')], text, opts({ isDismissed: (k) => k === shown?.key }));
    expect(out.issues).toEqual([]);
    expect(out.dropped).toEqual({ dismissed: 1 });
  });

  it('a category you turned off, or medium confidence under a "high" threshold, is dropped', () => {
    const text = 'Their going to the park tomorow.';
    const tone = raw('park', { category: 'tone' });
    const medium = raw('tomorow', { confidence: 'medium' });
    const categories = { ...NO_FILTER.categories, tone: false };
    const strict = runPipeline([tone, medium], text, opts({ categories, minConfidence: 'high' }));
    expect(strict.issues).toEqual([]);
    expect(strict.dropped).toEqual({ category: 1, confidence: 1 });
    const loose = runPipeline([tone, medium], text, opts());
    expect(loose.issues.map((i) => i.original)).toEqual(['park', 'tomorow']);
  });

  it('TXT-10: of overlapping issues the higher-priority one stays (correctness, then confidence)', () => {
    const text = 'Me and him goes to the shop.';
    const clarity = raw('Me and him goes', { category: 'clarity', replacements: ['He and I go'] });
    const grammar = raw('goes', { category: 'grammar', replacements: ['go'] });
    const medium = raw('him', { category: 'grammar', confidence: 'medium', replacements: ['he'] });
    const out = runPipeline([clarity, medium, grammar], text, opts());
    expect(out.issues.map((i) => i.original)).toEqual(['him', 'goes']);
    expect(out.dropped).toEqual({ overlap: 1 });
    // High confidence wins over medium for the same span.
    const a = raw('goes', { category: 'grammar', confidence: 'medium', replacements: ['went'] });
    const b = raw('goes', { category: 'grammar', replacements: ['go'] });
    expect(runPipeline([a, b], text, opts()).issues[0]?.replacements).toEqual(['go']);
  });

  it('TXT-10: issues that only touch do not overlap', () => {
    const text = 'teh cat';
    const out = runPipeline([raw('teh'), raw(' cat', { replacements: [' dog'] })], text, opts());
    expect(out.issues).toHaveLength(2);
  });

  it('LLM-11: more than 15 issues in one unit keeps the 15 most severe, in text order', () => {
    const wordsList = Array.from({ length: 20 }, (_, i) => `w${String(i).padStart(2, '0')}`);
    const text = wordsList.join(' ');
    const issues = wordsList.map((w, i) =>
      raw(w, { category: i < 5 ? 'tone' : 'spelling', replacements: [`${w}x`] }),
    );
    const out = runPipeline(issues, text, opts());
    expect(out.issues).toHaveLength(MAX_ISSUES_PER_PARAGRAPH);
    expect(out.issues.every((i) => i.category === 'spelling')).toBe(true);
    expect(out.issues.map((i) => i.start)).toEqual(
      [...out.issues.map((i) => i.start)].sort((a, b) => a - b),
    );
    expect(out.dropped).toEqual({ cap: 5 });
  });

  it('cuts a long explanation instead of dropping the issue', () => {
    const explanation = Array.from({ length: 30 }, () => 'word').join('  ');
    const [out] = runPipeline([raw('teh', { explanation })], 'teh cat', opts()).issues;
    expect(out?.explanation.split(' ')).toHaveLength(MAX_EXPLANATION_WORDS);
    expect(out?.explanation.endsWith('…')).toBe(true);
  });

  it('byPriority orders correctness, confidence, category, length, position', () => {
    const base = runPipeline([raw('teh')], 'teh cat', opts()).issues[0] as LiveIssue;
    const tone = { ...base, category: 'tone' as const };
    const medium = { ...base, confidence: 'medium' as const };
    const grammar = { ...base, category: 'grammar' as const };
    const longer = { ...base, end: base.end + 2 };
    const later = { ...base, start: 1, end: 4 };
    expect([tone, medium, longer, later, grammar, base].sort(byPriority)).toEqual([
      base,
      later,
      longer,
      grammar,
      medium,
      tone,
    ]);
  });

  it('property: every issue out is in the text, unique, non-overlapping, sorted and within the cap', () => {
    const word = fc.constantFrom('teh', 'cat', 'their', 'there', 'go', 'goes', 'a', 'an', 'it');
    fc.assert(
      fc.property(
        fc.array(word, { minLength: 1, maxLength: 30 }),
        fc.array(
          fc.record({
            pick: fc.nat(),
            span: fc.integer({ min: 1, max: 3 }),
            category: fc.constantFrom(...CATEGORIES),
            confidence: fc.constantFrom('high' as const, 'medium' as const),
          }),
          { maxLength: 40 },
        ),
        (tokens, picks) => {
          const text = tokens.join(' ');
          const issues = picks.map(({ pick, span, category, confidence }) => {
            const at = pick % tokens.length;
            const original = tokens.slice(at, at + span).join(' ');
            return raw(original, {
              category,
              confidence,
              context_before: tokens.slice(Math.max(0, at - 2), at).join(' '),
              context_after: tokens.slice(at + span, at + span + 2).join(' '),
            });
          });
          const out = runPipeline(issues, text, opts()).issues;
          expect(out.length).toBeLessThanOrEqual(MAX_ISSUES_PER_PARAGRAPH);
          for (const [i, issue] of out.entries()) {
            expect(text.slice(issue.start, issue.end)).toBe(issue.original);
            expect(issue.replacements.length).toBeGreaterThan(0);
            expect(issue.replacements).not.toContain(issue.original);
            const next = out[i + 1];
            if (next) expect(issue.end).toBeLessThanOrEqual(next.start);
          }
        },
      ),
    );
  });
});

describe('keepsCategory', () => {
  it('LTE-16: hybrid keeps correctness from LanguageTool and the rest from Claude; other engines keep all', () => {
    for (const category of CATEGORIES) {
      const correctness = ['spelling', 'grammar', 'punctuation'].includes(category);
      expect(keepsCategory('hybrid', 'languagetool', category)).toBe(correctness);
      expect(keepsCategory('hybrid', 'claude', category)).toBe(!correctness);
      expect(keepsCategory('claude', 'claude', category)).toBe(true);
      expect(keepsCategory('languagetool', 'languagetool', category)).toBe(true);
    }
  });
});
