// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplaceResult } from '../../../src/content/adapters/adapter';
import { CARD_MESSAGES, type CardState, createCards } from '../../../src/content/cards';
import type { LiveField, PlacedIssue } from '../../../src/content/live/field';
import type { Box } from '../../../src/content/live/geometry';
import type { Drawn, UnderlineOverlay } from '../../../src/content/live/overlay';
import type { LiveIssue } from '../../../src/shared/messages';
import type { Category } from '../../../src/shared/settings';

/**
 * The card controller (task 3.8) with a fake overlay and fake fields. The
 * real pointer, focus and layout are covered by tests/e2e/card.spec.ts.
 */

function issue(
  id: string,
  start: number,
  original: string,
  category: Category = 'spelling',
): PlacedIssue {
  return {
    id,
    unitKey: 'u1',
    start,
    end: start + original.length,
    original,
    replacements: [`${original}!`],
    category,
    explanation: 'Because.',
    confidence: 'high',
    contextBefore: '',
    contextAfter: '',
    key: `k-${id}`,
  };
}

function fakeField(fieldKey: string, issues: PlacedIssue[], caret = 0) {
  const el = document.createElement('textarea');
  document.body.append(el);
  let result: ReplaceResult | Error = { status: 'applied' } as ReplaceResult;
  const live = {
    fieldKey,
    destroyed: false,
    adapter: {
      el,
      getSelection: () => ({ start: caret, end: caret }),
      rangeRects: () => [new DOMRect(10, 5_000, 30, 20)],
    },
    issues: () => issues,
    sync: vi.fn(),
    request: vi.fn(),
    accept: vi.fn(() =>
      result instanceof Error ? Promise.reject(result) : Promise.resolve(result),
    ),
  };
  return {
    live: live as unknown as LiveField & typeof live,
    accept: live.accept,
    request: live.request,
    setResult: (next: ReplaceResult | Error) => {
      result = next;
    },
  };
}

const box = (left: number, top = 10): Box => ({ left, top, right: left + 20, bottom: top + 18 });

function setup(options: { focused?: LiveField | null } = {}) {
  let drawn: Drawn[] = [];
  const overlay = {
    issueAt: (x: number, y: number) =>
      drawn.find(
        (d) => x >= d.box.left && x <= d.box.right && y >= d.box.top && y <= d.box.bottom,
      ) ?? null,
    drawn: () => drawn,
    schedule: vi.fn(),
  };
  const shown: (CardState | null)[] = [];
  const toasts: [string, boolean][] = [];
  const hides: { test: (issue: LiveIssue) => boolean; reason: string; confirm: () => void }[] = [];
  const restore = vi.fn();
  const ports = {
    dismissAdd: vi.fn((_key: string) => Promise.resolve()),
    dictionaryAdd: vi.fn(() => Promise.resolve('added' as const)),
    categoryOff: vi.fn(() => Promise.resolve()),
  };
  const host = document.createElement('nib-root');
  document.documentElement.append(host);
  const life = new AbortController();
  const cards = createCards({
    overlay: () => overlay as unknown as UnderlineOverlay,
    focusedField: () => options.focused ?? null,
    hoverDelayMs: () => 250,
    show: (card) => shown.push(card),
    toast: (text, ok) => toasts.push([text, ok]),
    hide: (test, reason) => {
      const confirm = vi.fn();
      hides.push({ test, reason, confirm });
      return { confirm };
    },
    restorer: () => restore,
    ports,
    host: () => host,
    signal: life.signal,
  });
  const card = () => shown.at(-1) ?? null;
  const move = (x: number, y: number, target: EventTarget = document.body) =>
    target.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
  return {
    cards,
    overlay,
    shown,
    card,
    toasts,
    hides,
    restore,
    ports,
    host,
    life,
    move,
    draw: (next: Drawn[]) => {
      drawn = next;
      cards.drawn(next);
    },
  };
}

function drawnOf(
  live: LiveField,
  placed: PlacedIssue,
  at: Box,
  tone: Drawn['tone'] = 'light',
): Drawn {
  return { live, issue: placed, box: at, key: `${live.fieldKey}:${placed.id}:0`, tone };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('suggestion cards', () => {
  it('USR-01, OVL-16: a card opens after the pointer rests on an underline, unfocused', () => {
    const teh = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15);
    vi.advanceTimersByTime(249);
    expect(t.shown).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(t.card()).toMatchObject({
      id: 'f1:a',
      focused: false,
      issue: { original: 'teh', replacements: ['teh!'], category: 'spelling', kind: 'correctness' },
      anchor: box(0),
      tone: 'light',
    });
    // Spelling only: the dictionary is offered.
    expect(t.card()?.actions.addToDictionary).toBeTypeOf('function');
  });

  it('moves over Nib itself, or with nothing underlined, are ignored', () => {
    const teh = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    t.move(10, 15);
    vi.advanceTimersByTime(1_000);
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15, t.host);
    vi.advanceTimersByTime(1_000);
    expect(t.shown).toEqual([]);
  });

  it('the card follows its underline, takes the field tone, and closes when it goes', () => {
    const teh = issue('a', 0, 'teh', 'tone');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    expect(t.card()?.actions.addToDictionary).toBeUndefined();
    const count = t.shown.length;
    // The same place: nothing to redraw.
    t.draw([drawnOf(live, teh, box(0))]);
    expect(t.shown).toHaveLength(count);
    // Scrolled, and a dark background: it follows.
    t.draw([drawnOf(live, teh, box(0, 40), 'dark')]);
    expect(t.card()).toMatchObject({ anchor: box(0, 40), tone: 'dark' });
    // Gone (edited away or scrolled out): it closes.
    t.draw([]);
    expect(t.card()).toBeNull();
    expect(t.restore).not.toHaveBeenCalled();
  });

  it('typing closes a hover card in the next frame', () => {
    const teh = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true }));
    expect(t.card()).not.toBeNull();
    vi.advanceTimersByTime(20);
    expect(t.card()).toBeNull();
    expect(t.cards.current()).toBeNull();
  });

  it('Accept applies the fix; the card goes at once', async () => {
    const teh = issue('a', 0, 'teh');
    const field = fakeField('f1', [teh]);
    const { live } = field;
    const t = setup();
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    t.card()?.actions.accept(0);
    expect(t.card()).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(field.accept).toHaveBeenCalledWith('a', 0);
    expect(t.toasts).toEqual([]);
  });

  it('APL-01: Accept on changed text says so and checks again; other failures say why', async () => {
    const teh = issue('a', 0, 'teh');
    const field = fakeField('f1', [teh]);
    const t = setup();
    const open = () => {
      t.cards.close();
      t.draw([drawnOf(field.live, teh, box(0))]);
      t.move(100, 100);
      t.move(10, 15);
      vi.advanceTimersByTime(250);
    };
    const cases: [ReplaceResult | Error, [string, boolean] | null][] = [
      [{ status: 'stale' }, [CARD_MESSAGES.stale, true]],
      [{ status: 'blocked', reason: 'read-only' }, [CARD_MESSAGES.blocked, false]],
      [{ status: 'island' }, [CARD_MESSAGES.island, false]],
      [{ status: 'unsupported', rollbacks: 0 }, [CARD_MESSAGES.unsupported, false]],
      [new Error('boom'), [CARD_MESSAGES.failed, false]],
      [{ status: 'unchanged' }, null],
      [{ status: 'gone' }, null],
    ];
    for (const [result, toast] of cases) {
      t.toasts.length = 0;
      field.setResult(result);
      open();
      t.card()?.actions.accept(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(t.toasts).toEqual(toast ? [toast] : []);
    }
    expect(field.request).toHaveBeenCalledWith(0);
    expect(field.request).toHaveBeenCalledTimes(1);
  });

  it('USR-02: Dismiss hides that suggestion; Turn off hides the type and saves it', async () => {
    const teh = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    t.card()?.actions.dismiss();
    expect(t.card()).toBeNull();
    expect(t.hides[0]?.reason).toBe('dismiss');
    expect(t.hides[0]?.test(teh)).toBe(true);
    expect(t.hides[0]?.test(issue('b', 9, 'teh'))).toBe(false);
    // Task 3.10: the background remembers it by its key, then the page's hide is confirmed.
    await vi.advanceTimersByTimeAsync(0);
    expect(t.ports.dismissAdd).toHaveBeenCalledWith('k-a');
    expect(t.hides[0]?.confirm).toHaveBeenCalled();

    t.move(100, 100);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    t.card()?.actions.turnOff();
    expect(t.hides[1]?.test(issue('c', 9, 'other'))).toBe(true);
    expect(t.hides[1]?.test(issue('d', 9, 'other', 'grammar'))).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.ports.categoryOff).toHaveBeenCalledWith('spelling');
    expect(t.hides[1]?.confirm).toHaveBeenCalled();
    expect(t.toasts.at(-1)?.[0]).toContain('Spelling checks are off');

    // The background couldn't save it: say so; the page keeps hiding it.
    t.ports.categoryOff.mockRejectedValueOnce(new Error('gone'));
    t.move(100, 100);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    t.card()?.actions.turnOff();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.toasts.at(-1)).toEqual([CARD_MESSAGES.categoryFailed, false]);
    expect(t.hides[2]?.confirm).not.toHaveBeenCalled();
  });

  it('USR-02: a dismissal the background could not save stays hidden on this page, and says so', async () => {
    const teh = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    t.ports.dismissAdd.mockRejectedValueOnce(new Error('gone'));
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    t.card()?.actions.dismiss();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.hides[0]?.confirm).not.toHaveBeenCalled();
    expect(t.toasts).toEqual([[CARD_MESSAGES.dismissFailed, false]]);
  });

  it('USR-03: Add to dictionary hides the word everywhere and saves it', async () => {
    const teh = issue('a', 0, ' Teh ');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    const open = () => {
      t.move(100, 100);
      t.draw([drawnOf(live, teh, box(0))]);
      t.move(10, 15);
      vi.advanceTimersByTime(250);
    };
    open();
    t.card()?.actions.addToDictionary?.();
    expect(t.card()).toBeNull();
    expect(t.ports.dictionaryAdd).toHaveBeenCalledWith('Teh');
    const hide = t.hides[0];
    expect(hide?.reason).toBe('dictionary');
    expect(hide?.test({ ...teh, original: 'teh', replacements: ['the'] })).toBe(true);
    expect(hide?.test({ ...teh, original: 'other', replacements: ['others'] })).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(hide?.confirm).toHaveBeenCalled();

    t.ports.dictionaryAdd.mockResolvedValueOnce('full' as never);
    open();
    t.card()?.actions.addToDictionary?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.toasts.at(-1)).toEqual([CARD_MESSAGES.dictionaryFull, false]);
    expect(t.hides[1]?.confirm).not.toHaveBeenCalled();

    t.ports.dictionaryAdd.mockRejectedValueOnce(new Error('gone'));
    open();
    t.card()?.actions.addToDictionary?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.toasts.at(-1)).toEqual([CARD_MESSAGES.dictionaryFailed, false]);
  });

  it('OVL-15: next-issue opens a focused card after the caret, then the next, wrapping round', () => {
    const one = issue('a', 0, 'teh');
    const two = issue('b', 10, 'becuase');
    const { live } = fakeField('f1', [one, two], 5);
    const t = setup({ focused: live });
    t.draw([drawnOf(live, one, box(0)), drawnOf(live, two, box(60))]);
    expect(t.cards.next()).toBe(true);
    expect(t.card()).toMatchObject({ id: 'f1:b', focused: true });
    expect(t.cards.current()).toEqual({ id: 'f1:b', focused: true });
    // From the open card: the next one, wrapping to the first.
    expect(t.cards.next()).toBe(true);
    expect(t.card()).toMatchObject({ id: 'f1:a', focused: true });
    // The pointer doesn't close a focused card.
    t.move(300, 300);
    vi.advanceTimersByTime(1_000);
    expect(t.card()).toMatchObject({ id: 'f1:a' });
    // Esc: focus and the caret go back where they were before the first card.
    t.card()?.actions.close(true);
    expect(t.card()).toBeNull();
    expect(t.restore).toHaveBeenCalledTimes(1);
  });

  it('OVL-15: a focused card whose underline goes gives focus back', () => {
    const one = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [one]);
    const t = setup({ focused: live });
    t.draw([drawnOf(live, one, box(0))]);
    t.cards.next();
    t.draw([]);
    expect(t.card()).toBeNull();
    expect(t.restore).toHaveBeenCalledTimes(1);
  });

  it('OVL-15: Accept from a focused card that changes nothing gives focus back', async () => {
    const one = issue('a', 0, 'teh');
    const field = fakeField('f1', [one]);
    field.setResult({ status: 'unchanged' });
    const t = setup({ focused: field.live });
    t.draw([drawnOf(field.live, one, box(0))]);
    t.cards.next();
    t.card()?.actions.accept(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.restore).toHaveBeenCalledTimes(1);
  });

  it('OVL-15: an issue out of view is scrolled to, and its card opens once it is drawn', () => {
    const one = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [one]);
    const t = setup({ focused: live });
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    expect(t.cards.next()).toBe(true);
    expect(t.card()).toBeNull();
    expect(scrollBy).toHaveBeenCalled();
    expect(t.overlay.schedule).toHaveBeenCalled();
    t.draw([]);
    t.draw([drawnOf(live, one, box(0))]);
    expect(t.card()).toMatchObject({ id: 'f1:a', focused: true });

    // Covered by something on the page: after a few frames, say so.
    t.cards.close();
    t.draw([]);
    t.cards.next();
    t.draw([]);
    t.draw([]);
    expect(t.toasts).toEqual([]);
    t.draw([]);
    expect(t.toasts).toEqual([[CARD_MESSAGES.outOfView, false]]);
  });

  it('next-issue with no field or no issues', () => {
    expect(setup().cards.next()).toBe(false);
    const { live } = fakeField('f1', []);
    const t = setup({ focused: live });
    expect(t.cards.next()).toBe(true);
    expect(t.toasts).toEqual([[CARD_MESSAGES.noIssues, true]]);
    const gone = fakeField('f2', [issue('a', 0, 'teh')]);
    gone.live.destroyed = true;
    expect(setup({ focused: gone.live }).cards.next()).toBe(false);
  });

  it('stops listening once the page is done with it', () => {
    const teh = issue('a', 0, 'teh');
    const { live } = fakeField('f1', [teh]);
    const t = setup();
    t.draw([drawnOf(live, teh, box(0))]);
    t.move(10, 15);
    vi.advanceTimersByTime(250);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    t.life.abort();
    vi.advanceTimersByTime(1_000);
    const count = t.shown.length;
    t.move(10, 15);
    vi.advanceTimersByTime(1_000);
    expect(t.shown).toHaveLength(count);
    expect(t.cards.current()).toBeNull();
  });
});
