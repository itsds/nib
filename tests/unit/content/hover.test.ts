import { describe, expect, it } from 'vitest';
import { createHoverController } from '../../../src/content/live/hover';
import type { Timers } from '../../../src/content/scheduler';

/** Timers that run only when the test says so. */
function fakeTimers() {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    set(fn, ms) {
      const id = next++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clear(handle) {
      pending.delete(handle as number);
    },
  };
  function advance(ms: number) {
    now += ms;
    for (const [id, timer] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > now) continue;
      pending.delete(id);
      timer.fn();
    }
  }
  return { timers, advance, pending: () => pending.size };
}

/** Two words underlined: A at x 0-10, B at x 20-30. */
function setup(openMs = 250) {
  const clock = fakeTimers();
  const events: string[] = [];
  let card: { id: string; focused: boolean } | null = null;
  const hover = createHoverController<{ id: string }>({
    at: (x) => (x >= 0 && x <= 10 ? { id: 'A' } : x >= 20 && x <= 30 ? { id: 'B' } : null),
    openMs: () => openMs,
    closeMs: 300,
    current: () => card,
    open: (target, how) => {
      card = { id: target.id, focused: false };
      events.push(`open ${target.id} ${how}`);
    },
    close: () => {
      card = null;
      events.push('close');
    },
    timers: clock.timers,
  });
  return {
    hover,
    clock,
    events,
    setCard: (value: typeof card) => {
      card = value;
    },
  };
}

describe('hover cards', () => {
  it('USR-01: a card opens only after the pointer rests on an underline', () => {
    const { hover, clock, events } = setup();
    hover.move(5, 0);
    clock.advance(200);
    expect(events).toEqual([]);
    // Moving within the same underline doesn't restart the wait.
    hover.move(6, 0);
    clock.advance(50);
    expect(events).toEqual(['open A hover']);
  });

  it('passing over an underline opens nothing', () => {
    const { hover, clock, events } = setup();
    hover.move(5, 0);
    clock.advance(100);
    hover.move(15, 0);
    clock.advance(1_000);
    expect(events).toEqual([]);
    expect(clock.pending()).toBe(0);
  });

  it('closes after a grace period, unless the pointer reaches the card', () => {
    const { hover, clock, events } = setup();
    hover.move(5, 0);
    clock.advance(250);
    // Off the underline, towards the card.
    hover.move(15, 0);
    clock.advance(200);
    hover.enterCard();
    clock.advance(500);
    expect(events).toEqual(['open A hover']);
    // Moving over the card: nothing under the pointer, still open.
    hover.move(15, 40);
    clock.advance(500);
    expect(events).toEqual(['open A hover']);
    hover.leaveCard();
    clock.advance(299);
    expect(events).toEqual(['open A hover']);
    clock.advance(1);
    expect(events).toEqual(['open A hover', 'close']);
  });

  it('coming back to the underline keeps the card; another underline replaces it', () => {
    const { hover, clock, events } = setup();
    hover.move(5, 0);
    clock.advance(250);
    hover.move(15, 0);
    clock.advance(100);
    hover.move(5, 0);
    clock.advance(1_000);
    expect(events).toEqual(['open A hover']);
    hover.move(25, 0);
    clock.advance(250);
    expect(events).toEqual(['open A hover', 'open B hover']);
  });

  it('OVL-13: a click opens the card at once; a click on its own underline changes nothing', () => {
    const { hover, clock, events } = setup();
    hover.move(5, 0);
    hover.click(5, 0);
    clock.advance(1_000);
    expect(events).toEqual(['open A click']);
    hover.click(5, 0);
    hover.click(15, 0);
    expect(events).toEqual(['open A click']);
  });

  it('OVL-15: the pointer never opens over or closes a card opened from the keyboard', () => {
    const { hover, clock, events, setCard } = setup();
    setCard({ id: 'A', focused: true });
    hover.move(25, 0);
    clock.advance(1_000);
    hover.move(15, 0);
    clock.advance(1_000);
    hover.leaveCard();
    clock.advance(1_000);
    expect(events).toEqual([]);
  });

  it('a card closed by something else is not closed again; reset and destroy stop timers', () => {
    const { hover, clock, events, setCard } = setup();
    hover.move(5, 0);
    clock.advance(250);
    hover.move(15, 0);
    setCard(null);
    clock.advance(300);
    expect(events).toEqual(['open A hover']);

    hover.move(25, 0);
    hover.reset();
    clock.advance(1_000);
    expect(events).toEqual(['open A hover']);

    hover.move(25, 0);
    hover.destroy();
    clock.advance(1_000);
    hover.move(5, 0);
    hover.click(5, 0);
    clock.advance(1_000);
    expect(events).toEqual(['open A hover']);
    expect(clock.pending()).toBe(0);
  });

  it('uses real timers by default', async () => {
    const events: string[] = [];
    const hover = createHoverController<{ id: string }>({
      at: () => ({ id: 'A' }),
      openMs: () => 0,
      closeMs: 0,
      current: () => null,
      open: (target) => events.push(target.id),
      close: () => undefined,
    });
    hover.move(1, 1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(events).toEqual(['A']);
    hover.destroy();
  });
});
