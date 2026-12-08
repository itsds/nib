import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addWords,
  describeImport,
  dictionaryFileText,
  normalizeWord,
  parseDictionaryFile,
  removeWord,
  searchDictionary,
} from '../../../src/shared/dictionary';

describe('dictionary (task 4.3)', () => {
  it('normalizeWord keeps one line of 1–64 characters, as typed', () => {
    expect(normalizeWord('  Kubernetes ')).toBe('Kubernetes');
    expect(normalizeWord('New   York')).toBe('New York');
    expect(normalizeWord('x'.repeat(64))).toBe('x'.repeat(64));
    expect(normalizeWord('x'.repeat(65))).toBeNull();
    expect(normalizeWord('')).toBeNull();
    expect(normalizeWord('   ')).toBeNull();
    expect(normalizeWord('two\nlines')).toBeNull();
  });

  it('USR-03: addWords adds new words once, in any case, and keeps the existing ones', () => {
    const out = addWords(['Nib', 'GraphQL'], ['nib', 'Anthropic', 'anthropic', '', 'x\ny', 'Zoë']);
    expect(out.dictionary).toEqual(['Nib', 'GraphQL', 'Anthropic', 'Zoë']);
    expect(out).toMatchObject({ added: 2, existing: 2, invalid: 2, full: 0 });
  });

  it('USR-03: a full dictionary takes no more words and keeps what it has', () => {
    const out = addWords(['a', 'b'], ['c', 'd', 'a'], 3);
    expect(out.dictionary).toEqual(['a', 'b', 'c']);
    expect(out).toMatchObject({ added: 1, existing: 1, full: 1 });
  });

  it('removeWord removes a word in any case and nothing else', () => {
    expect(removeWord(['Nib', 'GraphQL', 'nibs'], 'NIB')).toEqual(['GraphQL', 'nibs']);
    expect(removeWord(['Nib'], 'other')).toEqual(['Nib']);
  });

  it('searchDictionary finds words containing the query, in alphabetical order', () => {
    const words = ['zebra', 'Kubernetes', 'kube-proxy', 'Anthropic'];
    expect(searchDictionary(words, 'KUBE')).toEqual(['kube-proxy', 'Kubernetes']);
    expect(searchDictionary(words, '')).toEqual(['Anthropic', 'kube-proxy', 'Kubernetes', 'zebra']);
    expect(searchDictionary(words, 'nothing')).toEqual([]);
  });

  it('import and export: one entry per line, blank lines and a BOM skipped', () => {
    expect(parseDictionaryFile('\uFEFFNib\r\n\r\nGraphQL\n  \nNew York\n')).toEqual([
      'Nib',
      'GraphQL',
      'New York',
    ]);
    expect(dictionaryFileText(['zebra', 'Anthropic'])).toBe('Anthropic\nzebra\n');
    expect(dictionaryFileText([])).toBe('');
  });

  it('describeImport says what an import did', () => {
    expect(describeImport({ added: 1, existing: 0, invalid: 0, full: 0 })).toBe('Added 1 word.');
    expect(describeImport({ added: 1200, existing: 1, invalid: 2, full: 3 })).toBe(
      "Added 1,200 words. 1 was already there. Skipped 2 (more than 64 characters). 3 didn't fit: the dictionary is full.",
    );
    expect(describeImport({ added: 0, existing: 2, invalid: 0, full: 0 })).toBe(
      'Added 0 words. 2 were already there.',
    );
  });

  it('property: export then import gives the same dictionary back', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ minLength: 1, maxLength: 64 })), (words) => {
        const { dictionary } = addWords([], words);
        const again = addWords([], parseDictionaryFile(dictionaryFileText(dictionary)));
        expect(new Set(again.dictionary)).toEqual(new Set(dictionary));
      }),
    );
  });
});
