import { describe, expect, it } from 'vitest';
import {
  type RawIssue,
  issueKey,
  toLiveIssues,
  wordsAfter,
  wordsBefore,
} from '../../../src/core/issues';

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
