import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { IssueCache, batches, planChecks, unitKey, unitsOf } from '../../../src/content/live/plan';
import type { LiveIssue } from '../../../src/shared/messages';

const ISSUE: LiveIssue = {
  start: 0,
  end: 3,
  original: 'teh',
  replacements: ['the'],
  category: 'spelling',
  explanation: 'Misspelt word.',
  confidence: 'high',
  contextBefore: '',
  contextAfter: 'cat',
  key: 'k1',
};

describe('unitsOf', () => {
  it('TXT-17: empty, whitespace-only and very short text gives nothing to send', () => {
    for (const text of ['', '   ', '\n\n \n', 'Hi there', 'ok ok ok', 'Two words.\n\nYes no']) {
      expect(unitsOf(text), JSON.stringify(text)).toEqual([]);
    }
    const plan = planChecks(unitsOf('  thx  '), () => false);
    expect(plan.fresh).toEqual([]);
    expect(batches(plan.fresh)).toEqual([]);
  });

  it('gives each paragraph with enough words, with its offsets in the field', () => {
    const text = 'I has a apple.\n\nok\n\nTheir going to the park.';
    const units = unitsOf(text);
    expect(units.map((u) => u.text)).toEqual(['I has a apple.', 'Their going to the park.']);
    for (const unit of units) expect(text.slice(unit.start, unit.end)).toBe(unit.text);
  });

  it('TXT-14: a right-to-left paragraph is not sent', () => {
    expect(unitsOf('שלום עולם, מה שלומך היום?\n\nThis one is English text.')).toHaveLength(1);
  });

  it('TXT-16: a paragraph over 2,000 characters becomes parts with context', () => {
    const sentence = 'This sentence is part of a very long paragraph that keeps going. ';
    const units = unitsOf(sentence.repeat(70).trim());
    expect(units.length).toBeGreaterThan(1);
    expect(units[1]?.contextBefore).toBeTruthy();
    expect(new Set(units.map((u) => u.key)).size).toBe(units.length);
  });

  it('keys are hashes: the same text and context give the same key, and no text', () => {
    const [a] = unitsOf('Their going to the park.');
    const [b] = unitsOf('Hello.\n\nTheir going to the park.').slice(-1);
    expect(a?.key).toBe(b?.key);
    expect(a?.key).not.toContain('park');
    expect(unitKey({ text: 'x y z', contextBefore: 'a' })).not.toBe(unitKey({ text: 'x y z' }));
  });
});

describe('planChecks', () => {
  const text = 'First paragraph is here.\n\nSecond paragraph is here.\n\nThird paragraph is here.';

  it('LLM-05: a paragraph checked before is answered from the cache; only changed ones are sent', () => {
    const units = unitsOf(text);
    const cached = new Set([units[0]?.key, units[2]?.key]);
    const plan = planChecks(units, (key) => cached.has(key));
    expect(plan.cached.map((u) => u.text)).toEqual([units[0]?.text, units[2]?.text]);
    expect(plan.fresh.map((u) => u.text)).toEqual([units[1]?.text]);
  });

  it('TIM-06: the paragraphs you can see go first, each group in text order', () => {
    const units = unitsOf(text);
    const plan = planChecks(
      units,
      () => false,
      (unit) => unit.text.startsWith('Third') || unit.text.startsWith('Second'),
    );
    expect(plan.fresh.map((u) => u.text.split(' ')[0])).toEqual(['Second', 'Third', 'First']);
  });

  it('the same paragraph twice is sent once', () => {
    const plan = planChecks(unitsOf('Same words in here.\n\nSame words in here.'), () => false);
    expect(plan.fresh).toHaveLength(1);
  });
});

describe('batches', () => {
  it('TIM-06: at most 8 units or 6,000 characters per request, in order', () => {
    const many = unitsOf(
      Array.from({ length: 20 }, (_, i) => `Paragraph number ${i} has some words.`).join('\n\n'),
    );
    const out = batches(many);
    expect(out.map((b) => b.length)).toEqual([8, 8, 4]);
    expect(out.flat()).toEqual(many);

    const long = unitsOf(
      Array.from({ length: 5 }, (_, i) => `${'word '.repeat(390)}end ${i}.`).join('\n\n'),
    );
    for (const batch of batches(long)) {
      expect(batch.reduce((n, u) => n + u.text.length, 0)).toBeLessThanOrEqual(6_000);
    }
  });

  it('property: batches keep every unit once, in order, within the limits', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 2_500 }), { maxLength: 40 }),
        fc.integer({ min: 1, max: 10 }),
        (sizes, paragraphs) => {
          const units = sizes.map((n, i) => ({
            id: `u${i}`,
            paragraphId: `p${i}`,
            start: 0,
            end: n,
            text: 'x'.repeat(n),
            key: `k${i}`,
          }));
          const out = batches(units, { paragraphs, chars: 6_000 });
          expect(out.flat()).toEqual(units);
          for (const batch of out) {
            expect(batch.length).toBeLessThanOrEqual(paragraphs);
            const chars = batch.reduce((n, u) => n + u.text.length, 0);
            // A single unit larger than the limit still goes, alone.
            expect(batch.length === 1 || chars <= 6_000).toBe(true);
          }
        },
      ),
    );
  });
});

describe('IssueCache (content side)', () => {
  it('LLM-05: keeps answers by key, drops the least recently used beyond its size', () => {
    const cache = new IssueCache(2);
    cache.set('a', [ISSUE]);
    cache.set('b', []);
    expect(cache.get('a')).toEqual([ISSUE]);
    cache.set('c', []);
    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.get('missing')).toBeUndefined();
    expect(cache.size).toBe(2);
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it('USR-03: drop() removes matching issues from every answer and keeps the rest', () => {
    const cache = new IssueCache();
    const other = { ...ISSUE, key: 'other', category: 'grammar' as const };
    cache.set('a', [ISSUE, other]);
    cache.set('b', [other]);
    cache.set('c', []);
    cache.drop((issue) => issue.key === ISSUE.key);
    expect(cache.get('a')).toEqual([other]);
    expect(cache.get('b')).toEqual([other]);
    expect(cache.get('c')).toEqual([]);
    expect(cache.size).toBe(3);
  });
});
