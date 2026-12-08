import { describe, expect, it, vi } from 'vitest';
import type { ReplaceResult } from '../../../src/content/adapters/adapter';
import type { LiveField, PlacedIssue } from '../../../src/content/live/field';
import { fixAll, fixAllMessage, fixAllTargets, fixable } from '../../../src/content/live/fix-all';
import type { Category } from '../../../src/shared/settings';

function issue(
  id: string,
  start: number,
  category: Category = 'spelling',
  confidence: PlacedIssue['confidence'] = 'high',
): PlacedIssue {
  return {
    id,
    unitKey: 'u1',
    start,
    end: start + 3,
    original: 'abc',
    replacements: ['abd'],
    category,
    explanation: '',
    confidence,
    contextBefore: '',
    contextAfter: '',
    key: `k-${id}`,
  };
}

function fakeLive(results: Record<string, ReplaceResult | Error>) {
  const order: string[] = [];
  const accept = vi.fn((id: string) => {
    order.push(id);
    const result = results[id] ?? { status: 'applied' };
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  });
  return { live: { accept } as unknown as LiveField, accept, order };
}

describe('fixable (LLM-06)', () => {
  it('takes only high-confidence spelling, grammar and punctuation', () => {
    expect(fixable({ category: 'spelling', confidence: 'high' })).toBe(true);
    expect(fixable({ category: 'grammar', confidence: 'high' })).toBe(true);
    expect(fixable({ category: 'punctuation', confidence: 'high' })).toBe(true);
    expect(fixable({ category: 'spelling', confidence: 'medium' })).toBe(false);
    expect(fixable({ category: 'clarity', confidence: 'high' })).toBe(false);
    expect(fixable({ category: 'tone', confidence: 'high' })).toBe(false);
  });
});

describe('fixAllTargets', () => {
  it('LLM-06, TIM-08: the clear fixes only, from the last to the first', () => {
    const issues = [
      issue('a', 0),
      issue('b', 10, 'clarity'),
      issue('c', 20, 'grammar'),
      issue('d', 30, 'spelling', 'medium'),
      issue('e', 40, 'punctuation'),
    ];
    expect(fixAllTargets(issues).map((i) => i.id)).toEqual(['e', 'c', 'a']);
  });
});

describe('fixAll', () => {
  it('TIM-08: applies each in order, skips a stale one and says "Applied 5 of 6"', async () => {
    const targets = fixAllTargets([0, 10, 20, 30, 40, 50].map((at, n) => issue(`i${n}`, at)));
    const { live, order } = fakeLive({ i3: { status: 'stale' } });
    const result = await fixAll(live, targets);
    expect(order).toEqual(['i5', 'i4', 'i3', 'i2', 'i1', 'i0']);
    expect(result).toEqual({ applied: 5, total: 6 });
    expect(fixAllMessage(result)).toBe('Applied 5 of 6');
  });

  it('counts a failed or refused edit as not applied and goes on', async () => {
    const targets = [issue('a', 20), issue('b', 10), issue('c', 0)];
    const { live, order } = fakeLive({
      a: new Error('boom'),
      b: { status: 'unchanged' },
    });
    expect(await fixAll(live, targets)).toEqual({ applied: 1, total: 3 });
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('FLD-13: stops when the field left the page', async () => {
    const targets = [issue('a', 20), issue('b', 10), issue('c', 0)];
    const { live, order } = fakeLive({ b: { status: 'gone' } });
    expect(await fixAll(live, targets)).toEqual({ applied: 1, total: 3 });
    expect(order).toEqual(['a', 'b']);
  });

  it('nothing to fix: "Applied 0 of 0"', async () => {
    const { live, accept } = fakeLive({});
    const result = await fixAll(live, []);
    expect(accept).not.toHaveBeenCalled();
    expect(fixAllMessage(result)).toBe('Applied 0 of 0');
  });
});
