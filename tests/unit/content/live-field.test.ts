import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Adapter, Change, TextSnapshot } from '../../../src/content/adapters/adapter';
import { type LiveField, createLiveField } from '../../../src/content/live/field';
import { IssueCache } from '../../../src/content/live/plan';
import type { Gate } from '../../../src/content/scheduler';
import type { LiveIssue, RequestOf, SendFn } from '../../../src/shared/messages';

/**
 * Live checking of one field (task 3.5) with a fake field and a fake
 * background whose answers the test releases by hand, so they can arrive
 * late. The real editors run in tests/e2e/live.spec.ts.
 */

const DEBOUNCE = 800;
const MISTAKES: Record<string, string> = { teh: 'the', recieve: 'receive', alot: 'a lot' };

/** A field whose text the test sets; changes reach listeners in a microtask, like the adapters. */
class FakeField {
  version = 0;
  text: string;
  live: ReturnType<Adapter['liveCheck']> = { on: true };
  readonly life = new AbortController();
  readonly listeners = new Set<(change: Change) => void>();

  constructor(text = '') {
    this.text = text;
  }

  type(text: string, composing = false): void {
    this.text = text;
    this.version += 1;
    const change = { version: this.version, composing };
    for (const listener of this.listeners) listener(change);
  }

  get adapter(): Adapter {
    return {
      el: {} as HTMLElement,
      kind: 'textarea',
      quirk: null,
      signal: this.life.signal,
      destroyed: this.life.signal.aborted,
      getText: (): TextSnapshot =>
        ({
          version: this.version,
          dom: this.text,
          text: this.text,
          map: {},
          blockBreaks: [],
        }) as unknown as TextSnapshot,
      getSelection: () => null,
      rangeRects: () => [],
      spanRects: (spans) => spans.map(() => []),
      // Like the adapters: the span must still read `expect`; the change reaches listeners.
      replace: (start, end, text, options) => {
        if (options?.expect !== undefined && this.text.slice(start, end) !== options.expect) {
          return Promise.resolve({ status: 'stale' });
        }
        this.type(this.text.slice(0, start) + text + this.text.slice(end));
        return Promise.resolve({ status: 'applied', edit: {} as never, rollbacks: 0 });
      },
      liveCheck: () => this.live,
      onChange: (listener) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
      },
      onLayoutChange: () => () => undefined,
      watching: () => 0,
      destroy: () => this.life.abort(),
    };
  }
}

/** What the fake model finds in a unit's text: each known misspelling, with offsets in that text. */
function findIssues(text: string): LiveIssue[] {
  const issues: LiveIssue[] = [];
  for (const m of text.matchAll(/[\p{L}]+/gu)) {
    const fix = MISTAKES[m[0]];
    if (!fix) continue;
    issues.push({
      start: m.index,
      end: m.index + m[0].length,
      original: m[0],
      replacements: [fix],
      category: 'spelling',
      explanation: 'Spelling.',
      confidence: 'high',
      contextBefore: '',
      contextAfter: '',
      key: `k${m[0]}`,
    });
  }
  return issues;
}

interface Pending {
  request: RequestOf<'check.request'>;
  answer: () => void;
  fail: (code: string) => void;
}

/** A background that answers when the test says so. */
function fakeBackground() {
  const pending: Pending[] = [];
  const cancels: string[] = [];
  const send = vi.fn<SendFn>((sent) => {
    const message = sent as RequestOf<'check.request'> | RequestOf<'check.cancel'>;
    if (message.type === 'check.cancel') {
      cancels.push(message.fieldKey);
      return Promise.resolve({ ok: true, data: { cancelled: 1 } });
    }
    const request = message;
    return new Promise((resolve) => {
      pending.push({
        request,
        answer: () =>
          resolve({
            ok: true,
            data: {
              results: request.paragraphs.map((p) => ({ id: p.id, issues: findIssues(p.text) })),
            },
          }),
        fail: (code) => resolve({ ok: false, code }),
      });
    });
  });
  /** Answer the oldest request. */
  const next = async () => {
    const first = pending.shift();
    first?.answer();
    await vi.advanceTimersByTimeAsync(0);
    return first;
  };
  return { send, pending, cancels, next };
}

function setup(
  text = '',
  options: {
    gate?: () => Gate | null;
    visible?: (key: string) => boolean;
    hidden?: (issue: LiveIssue) => boolean;
  } = {},
) {
  const field = new FakeField(text);
  const bg = fakeBackground();
  const cache = new IssueCache();
  const updates = vi.fn();
  const onAccepted = vi.fn();
  const live = createLiveField({
    adapter: field.adapter,
    fieldKey: 'f1',
    site: 'https://example.com',
    formality: () => 'neutral',
    debounceMs: () => DEBOUNCE,
    blocked: options.gate ?? (() => null),
    cache,
    send: bg.send,
    // Frames run at once: what happens "in the next frame" happens before any timer.
    frame: (fn) => {
      fn();
      return () => undefined;
    },
    ...(options.visible
      ? {
          visibleKeys: (units) =>
            new Set(units.filter((u) => options.visible?.(u.text)).map((u) => u.key)),
        }
      : {}),
    onUpdate: updates,
    onAccepted,
    ...(options.hidden ? { hidden: options.hidden } : {}),
  });
  /** Type, then let the change reach the field (a microtask). */
  const type = async (next: string, composing = false) => {
    field.type(next, composing);
    await vi.advanceTimersByTimeAsync(0);
  };
  const pause = () => vi.advanceTimersByTimeAsync(DEBOUNCE);
  return { field, bg, cache, live, updates, onAccepted, type, pause };
}

/** The issues as the text they cover, checking each lands on its own words. */
function shown(live: LiveField, text: string): string[] {
  return live.issues().map((issue) => {
    expect(text.slice(issue.start, issue.end)).toBe(issue.original);
    return issue.original;
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('live field', () => {
  it('checks after a pause and places the answer on the text', async () => {
    const { bg, live, type, pause } = setup();
    const text = 'I will recieve teh parcel tomorrow morning.';
    await type(text);
    expect(bg.pending).toHaveLength(0);
    await pause();
    expect(bg.pending).toHaveLength(1);
    expect(live.status()).toEqual({ state: 'checking' });
    expect(bg.pending[0]?.request).toMatchObject({
      fieldKey: 'f1',
      site: 'https://example.com',
      formality: 'neutral',
      paragraphs: [{ text }],
    });
    await bg.next();
    expect(shown(live, text)).toEqual(['recieve', 'teh']);
    expect(live.status()).toEqual({ state: 'done' });
  });

  it('TIM-02: an edit inside an underlined word removes that underline at once, before any re-check', async () => {
    const { bg, live, type, pause, updates } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    updates.mockClear();
    const next = 'I will recieve tehh parcel tomorrow morning.';
    await type(next);
    expect(shown(live, next)).toEqual(['recieve']);
    expect(updates).toHaveBeenCalled();
    expect(bg.pending).toHaveLength(0);
  });

  it('TIM-03: an edit before an issue moves it by its text, not by old offsets', async () => {
    const { bg, live, type, pause } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    const next = 'Honestly, I will recieve teh parcel tomorrow morning.';
    await type(next);
    expect(shown(live, next)).toEqual(['recieve', 'teh']);
    expect(live.issues()[0]?.start).toBe(next.indexOf('recieve'));
  });

  it('TIM-01: an answer for text that changed while it was out is moved; issues in changed parts are dropped', async () => {
    const { bg, live, type, pause } = setup();
    await type('We recieve alot of mail and teh post is slow.');
    await pause();
    expect(bg.pending).toHaveLength(1);
    // While the check is out: a word before the issues, and a fix inside one.
    const next = 'Today we recieve alot of mail and the post is slow.';
    await type(next.replace('Today we', 'We'));
    await type(next);
    await bg.next();
    expect(shown(live, next)).toEqual(['recieve', 'alot']);
    // The changed paragraph is checked again after the pause.
    await pause();
    expect(bg.pending).toHaveLength(1);
    await bg.next();
    expect(shown(live, next)).toEqual(['recieve', 'alot']);
  });

  it('TIM-01: a changed paragraph keeps the issues outside the change until its re-check', async () => {
    const { bg, live, type, pause } = setup();
    const first = 'We recieve alot of mail and teh post is slow.';
    await type(first);
    await pause();
    await bg.next();
    const next = `${first} More soon`;
    await type(next);
    expect(shown(live, next)).toEqual(['recieve', 'alot', 'teh']);
  });

  it('LLM-05, TIM-10: only changed paragraphs are sent; the others come from the cache', async () => {
    const { bg, live, type, pause } = setup();
    const a = 'We recieve alot of mail every day.';
    const b = 'Teh post office is very slow here.';
    await type(`${a}\n\n${b}`);
    await pause();
    await bg.next();
    const b2 = 'The post office is slow here, teh end.';
    await type(`${a}\n\n${b2}`);
    await pause();
    expect(bg.pending[0]?.request.paragraphs.map((p) => p.text)).toEqual([b2]);
    await bg.next();
    expect(shown(live, `${a}\n\n${b2}`)).toEqual(['recieve', 'alot', 'teh']);
    // Back to text checked before: nothing is sent.
    await type(`${a}\n\n${b}`);
    await pause();
    expect(bg.pending).toHaveLength(0);
    expect(live.status()).toEqual({ state: 'done' });
  });

  it('TIM-06: a long paste goes in batches, visible units first, one batch at a time', async () => {
    const paragraphs = Array.from(
      { length: 12 },
      (_, i) => `Paragraph ${i} says we recieve mail every day.`,
    );
    const { bg, live, type, pause } = setup('', {
      visible: (text) => text.startsWith('Paragraph 1'),
    });
    await type(paragraphs.join('\n\n'));
    await pause();
    expect(bg.pending).toHaveLength(1);
    const firstBatch = bg.pending[0]?.request.paragraphs.map((p) => p.text.slice(0, 12)) ?? [];
    expect(firstBatch.slice(0, 3)).toEqual(['Paragraph 1 ', 'Paragraph 10', 'Paragraph 11']);
    expect(firstBatch).toHaveLength(8);
    await bg.next();
    expect(live.issues()).toHaveLength(8);
    expect(bg.pending).toHaveLength(1);
    await bg.next();
    expect(live.issues()).toHaveLength(12);
    expect(live.status()).toEqual({ state: 'done' });
  });

  it('typing between batches stops the rest; the next check plans afresh', async () => {
    const paragraphs = Array.from({ length: 10 }, (_, i) => `Line ${i} has teh word in it.`);
    const { bg, type, pause } = setup();
    await type(paragraphs.join('\n\n'));
    await pause();
    await type(`${paragraphs.join('\n\n')} more`);
    await bg.next();
    expect(bg.pending).toHaveLength(0);
    await pause();
    // Only the last paragraph changed, and the two never sent.
    expect(bg.pending[0]?.request.paragraphs).toHaveLength(2);
  });

  it('TIM-15: an answer for a field that is gone is dropped silently, and its check cancelled', async () => {
    const { bg, field, live, type, pause, updates } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    updates.mockClear();
    field.adapter.destroy();
    expect(live.destroyed).toBe(true);
    expect(bg.cancels).toEqual(['f1']);
    await bg.next();
    expect(updates).not.toHaveBeenCalled();
    expect(live.issues()).toEqual([]);
  });

  it('TIM-16: a fix accepted while a re-check is in flight wins: the answer is discarded there', async () => {
    const { bg, live, type, pause } = setup();
    const a = 'We recieve alot of mail every day.';
    const b = 'Teh post office is slow and teh van is late.';
    await type(`${a}\n\n${b}`);
    await pause();
    const first = await bg.next();
    const bKey = first?.request.paragraphs[1]?.id;
    // An edit in paragraph b starts a re-check of it...
    const b2 = `${b} Again`;
    await type(`${a}\n\n${b2}`);
    await pause();
    expect(bg.pending).toHaveLength(1);
    // ...and while it is out, you accept a fix in paragraph b.
    const accepted = `${a}\n\n${b2.replace('Teh', 'The')}`;
    await type(accepted);
    live.accepted(accepted.indexOf('The post'));
    await bg.next();
    // The in-flight answer is discarded in b; what was shown there stays.
    expect(shown(live, accepted)).toEqual(['recieve', 'alot', 'teh']);
    expect(live.issues().find((i) => i.original === 'teh')?.unitKey).toBe(bKey);
  });

  it('TIM-16: answers for other paragraphs still land', async () => {
    const { bg, live, type, pause } = setup();
    const a = 'We recieve alot of mail every day.';
    const b = 'Teh post office is slow and teh van is late.';
    await type(`${a}\n\n${b}`);
    await pause();
    const accepted = `${a}\n\n${b.replace('Teh', 'The')}`;
    await type(accepted);
    live.accepted(accepted.indexOf('The post'));
    await bg.next();
    expect(shown(live, accepted)).toEqual(['recieve', 'alot']);
  });

  it('Accept applies the fix, drops that issue, keeps the others, and re-checks the paragraph', async () => {
    const { bg, field, live, type, pause, onAccepted } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    const teh = live.issues().find((i) => i.original === 'teh');
    expect(await live.accept(teh?.id ?? '')).toMatchObject({ status: 'applied' });
    // Counted for the usage dashboard (task 4.6).
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(field.text).toBe('I will recieve the parcel tomorrow morning.');
    expect(shown(live, field.text)).toEqual(['recieve']);
    await pause();
    expect(bg.pending).toHaveLength(1);
    await bg.next();
    expect(shown(live, field.text)).toEqual(['recieve']);
  });

  it('Accept of an issue whose text changed, or that is gone, changes nothing', async () => {
    const { bg, field, live, type, pause, onAccepted } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    const [first] = live.issues();
    // The text changed under the issue, but no frame has synced it yet.
    field.text = field.text.replace('recieve', 'reciev');
    expect(await live.accept(first?.id ?? '')).toEqual({ status: 'stale' });
    expect(await live.accept('nothing')).toEqual({ status: 'stale' });
    live.destroy();
    expect(await live.accept(first?.id ?? '')).toEqual({ status: 'gone' });
    expect(field.text).toBe('I will reciev teh parcel tomorrow morning.');
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it('TIM-16: Accept while the paragraph is being re-checked: the accept wins', async () => {
    const { bg, live, field, type, pause } = setup();
    await type('We recieve alot of mail and teh post is slow every day.');
    await pause();
    await bg.next();
    await type(`${field.text} Yes`);
    await pause();
    expect(bg.pending).toHaveLength(1);
    const inFlight = bg.pending[0]?.request.paragraphs[0]?.id;
    const alot = live.issues().find((i) => i.original === 'alot');
    expect(await live.accept(alot?.id ?? '')).toMatchObject({ status: 'applied' });
    await bg.next();
    // The answer for the text before the accept is discarded: what shows is what was shown.
    expect(shown(live, field.text)).toEqual(['recieve', 'teh']);
    expect(live.issues().some((i) => i.unitKey === inFlight)).toBe(false);
  });

  it('TIM-04: while composing nothing moves and nothing is sent', async () => {
    const { bg, live, type, pause } = setup();
    const text = 'I will recieve teh parcel tomorrow morning.';
    await type(text);
    await pause();
    await bg.next();
    await type(`${text} か`, true);
    expect(live.composing()).toBe(true);
    live.sync();
    await pause();
    expect(bg.pending).toHaveLength(0);
    expect(shown(live, text)).toEqual(['recieve', 'teh']);
    await type(`${text} かん`);
    expect(live.composing()).toBe(false);
    await pause();
    expect(bg.pending).toHaveLength(1);
  });

  it('a closed gate keeps the edit pending; resume() sends it', async () => {
    let gate: Gate | null = 'hidden';
    const { bg, live, type, pause } = setup('', { gate: () => gate });
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    expect(bg.pending).toHaveLength(0);
    gate = null;
    live.resume();
    expect(bg.pending).toHaveLength(1);
  });

  it('request() and flush() check without waiting for an edit', async () => {
    const { bg, live } = setup('I will recieve teh parcel tomorrow morning.');
    live.request(0);
    expect(bg.pending).toHaveLength(1);
    await bg.next();
    live.flush();
    expect(bg.pending).toHaveLength(0);
  });

  it('errors and pauses show in the status; ABORTED is silent', async () => {
    const { bg, live, type, pause } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    bg.pending.shift()?.fail('RATE_LIMITED');
    await vi.advanceTimersByTimeAsync(0);
    expect(live.status()).toEqual({ state: 'error', code: 'RATE_LIMITED' });

    await type('I will recieve teh parcel tomorrow evening.');
    await pause();
    bg.pending.shift()?.fail('ABORTED');
    await vi.advanceTimersByTimeAsync(0);
    expect(live.status()).toEqual({ state: 'checking' });

    bg.send.mockImplementationOnce(() =>
      Promise.resolve({ ok: true, data: { results: [], paused: true } }),
    );
    await type('I will recieve teh parcel tomorrow at noon.');
    await pause();
    expect(live.status()).toEqual({ state: 'paused' });
  });

  it('a field too long or a search box is not checked, and shows nothing', async () => {
    const { bg, field, live, type, pause } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    field.live = { on: false, reason: 'too-long' };
    await type('I will recieve teh parcel tomorrow night.');
    await pause();
    expect(bg.pending).toHaveLength(0);
    expect(live.issues()).toEqual([]);
    expect(live.status()).toEqual({ state: 'idle' });
  });

  it('USR-02, USR-03: hidden issues never show; refilter() applies a new filter at once', async () => {
    const hide = new Set<string>(['recieve']);
    const { bg, cache, live, type, pause, updates } = setup('', {
      hidden: (issue) => hide.has(issue.original),
    });
    const text = 'I will recieve teh parcel alot sooner.';
    await type(text);
    await pause();
    await bg.next();
    // Hidden in the answer, and not cached for the next check either.
    expect(shown(live, text)).toEqual(['teh', 'alot']);
    expect([...cache.get(live.issues()[0]?.unitKey ?? '')!].map((i) => i.original)).toEqual([
      'teh',
      'alot',
    ]);

    // A word added to the dictionary: gone at once, without a check.
    hide.add('teh');
    updates.mockClear();
    live.refilter();
    expect(shown(live, text)).toEqual(['alot']);
    expect(updates).toHaveBeenCalledTimes(1);
    // Nothing more to hide: no update.
    live.refilter();
    expect(updates).toHaveBeenCalledTimes(1);
    expect(bg.pending).toHaveLength(0);

    // A cached answer is filtered too when the field is rebuilt from it.
    hide.add('alot');
    live.request(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(shown(live, text)).toEqual([]);
    live.destroy();
    live.refilter();
  });

  it('TIM-09: clear() forgets the issues and cancels the check that is out', async () => {
    const { bg, live, type, pause } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    await type('I will recieve teh parcel tomorrow evening.');
    await pause();
    live.clear();
    expect(live.issues()).toEqual([]);
    expect(bg.cancels).toEqual(['f1']);
    await bg.next();
    expect(live.issues()).toEqual([]);
    // Idle: nothing to cancel.
    live.clear();
    live.destroy();
    live.destroy();
    expect(bg.cancels).toEqual(['f1']);
    live.accepted(0);
    live.sync();
  });

  it('TIM-09, SITE-CL-04: sending empties the field: the underlines go and the check out is cancelled', async () => {
    const { bg, live, type, pause, updates } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    expect(live.issues()).toHaveLength(2);
    await type('I will recieve teh parcel tomorrow evening.');
    await pause();
    expect(bg.pending).toHaveLength(1);
    updates.mockClear();
    // The chat app sends and clears the box.
    await type('');
    expect(live.issues()).toEqual([]);
    expect(live.status()).toEqual({ state: 'idle' });
    expect(bg.cancels).toEqual(['f1']);
    expect(updates).toHaveBeenCalled();
    // The late answer lands on nothing, and no new check is sent.
    await bg.next();
    await pause();
    expect(live.issues()).toEqual([]);
    expect(bg.pending).toHaveLength(0);
    expect(live.status()).toEqual({ state: 'idle' });
    // Typing again checks again.
    await type('Did you recieve it?');
    await pause();
    expect(bg.pending).toHaveLength(1);
  });

  it('TIM-09: a box the site cleared from script, with no event, is noticed at the next sync()', async () => {
    const { bg, field, live, type, pause } = setup();
    await type('I will recieve teh parcel tomorrow morning.');
    await pause();
    await bg.next();
    expect(live.issues()).toHaveLength(2);
    // No change event: the adapter sees it when the text is next read.
    field.text = '\n  ';
    field.version += 1;
    live.sync();
    expect(live.issues()).toEqual([]);
    expect(live.status()).toEqual({ state: 'idle' });
    // Nothing was out: nothing to cancel.
    expect(bg.cancels).toEqual([]);
  });

  it('TIM-09: an empty field is idle, never "all good", and costs nothing', async () => {
    const { bg, live, pause } = setup('   ');
    live.request();
    await pause();
    expect(bg.pending).toHaveLength(0);
    expect(live.status()).toEqual({ state: 'idle' });
  });

  it('TIM-01 (fuzz): random typing while answers arrive late never puts an issue on the wrong text', async () => {
    const words = ['teh', 'cat', 'recieve', 'mail', 'alot', 'the', 'a', 'we'];
    const op = fc.oneof(
      fc.record({
        kind: fc.constant('insert' as const),
        at: fc.nat(),
        word: fc.constantFrom(...words),
      }),
      fc.record({
        kind: fc.constant('delete' as const),
        at: fc.nat(),
        count: fc.integer({ min: 1, max: 6 }),
      }),
      fc.record({ kind: fc.constant('newline' as const), at: fc.nat() }),
      fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 1_200 }) }),
      fc.record({ kind: fc.constant('answer' as const) }),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...words), { minLength: 4, maxLength: 20 }),
        fc.array(op, { maxLength: 30 }),
        async (start, ops) => {
          const { field, live, bg, type, pause } = setup();
          await type(start.join(' '));
          await pause();
          for (const o of ops) {
            const text = field.text;
            if (o.kind === 'insert') {
              const at = o.at % (text.length + 1);
              await type(`${text.slice(0, at)} ${o.word} ${text.slice(at)}`);
            } else if (o.kind === 'delete') {
              const at = o.at % (text.length + 1);
              await type(text.slice(0, at) + text.slice(at + o.count));
            } else if (o.kind === 'newline') {
              const at = o.at % (text.length + 1);
              await type(`${text.slice(0, at)}\n\n${text.slice(at)}`);
            } else if (o.kind === 'wait') {
              await vi.advanceTimersByTimeAsync(o.ms);
            } else {
              await bg.next();
            }
            live.sync();
            for (const issue of live.issues()) {
              expect(field.text.slice(issue.start, issue.end)).toBe(issue.original);
              expect(MISTAKES[issue.original]).toBeDefined();
              expect(/\p{L}/u.test(field.text.charAt(issue.start - 1))).toBe(false);
              expect(/\p{L}/u.test(field.text.charAt(issue.end))).toBe(false);
            }
          }
          live.destroy();
        },
      ),
      { numRuns: 150 },
    );
  });
});
