import { describe, expect, it } from 'vitest';
import { createDismissStore } from '../../../src/background/dismissed';
import { DISMISS_TTL_DAYS, STORAGE_KEYS } from '../../../src/shared/constants';
import { issueKey } from '../../../src/core/issues';
import { memoryStorage } from '../../helpers/memory-storage';

const DAY = 86_400_000;
const START = 1_800_000_000_000;
const KEY = STORAGE_KEYS.dismissed;

function setup(options: { max?: number; initial?: Record<string, unknown> } = {}) {
  const mem = memoryStorage(options.initial);
  const clock = { now: START };
  const store = createDismissStore({
    area: mem.area,
    now: () => clock.now,
    ...(options.max ? { max: options.max } : {}),
  });
  return { mem, clock, store };
}

describe('dismiss store (task 3.10)', () => {
  it('USR-02: remembers a key, and a second dismissal renews it', async () => {
    const { store, mem, clock } = setup();
    expect(await store.add('iabc')).toBe('added');
    expect([...(await store.current())]).toEqual(['iabc']);
    clock.now += DAY;
    expect(await store.add('iabc')).toBe('exists');
    expect(mem.data.get(KEY)).toEqual({ iabc: START + DAY });
  });

  it(`USR-02: a dismissal lasts ${DISMISS_TTL_DAYS} days, then the suggestion may come back`, async () => {
    const { store, clock, mem } = setup();
    await store.add('iold');
    clock.now += (DISMISS_TTL_DAYS - 1) * DAY;
    await store.add('inew');
    expect([...(await store.current())].sort()).toEqual(['inew', 'iold']);
    clock.now += DAY;
    expect([...(await store.current())]).toEqual(['inew']);
    // The next write leaves the expired one out of storage too.
    await store.add('ithird');
    expect(Object.keys(mem.data.get(KEY) as object).sort()).toEqual(['inew', 'ithird']);
  });

  it('keeps at most `max`: the oldest go first', async () => {
    const { store, clock } = setup({ max: 3 });
    for (const key of ['ia', 'ib', 'ic', 'id']) {
      await store.add(key);
      clock.now += 1_000;
    }
    expect([...(await store.current())]).toEqual(['ib', 'ic', 'id']);
    // Renewing one moves it to the back of the line.
    await store.add('ib');
    await store.add('ie');
    expect([...(await store.current())]).toEqual(['id', 'ib', 'ie']);
  });

  it('two quick dismissals both stay', async () => {
    const { store } = setup();
    await Promise.all([store.add('ione'), store.add('itwo'), store.add('ithree')]);
    expect([...(await store.current())].sort()).toEqual(['ione', 'ithree', 'itwo']);
  });

  it('ignores what is malformed in storage: not keys, not times, future dates', async () => {
    const { store } = setup({
      initial: {
        [KEY]: {
          igood: START - DAY,
          'some text': START,
          inan: Number.NaN,
          istring: 'yesterday',
          ifuture: START + 10 * DAY,
        },
      },
    });
    expect([...(await store.current())]).toEqual(['igood']);
    for (const stored of [null, 'x', [1, 2], 5]) {
      const other = setup({ initial: { [KEY]: stored } });
      expect((await other.store.current()).size).toBe(0);
      expect(await other.store.add('ia')).toBe('added');
    }
  });

  it('PRV-04: storage holds hashes and times, never the text', async () => {
    const { store, mem } = setup();
    const key = issueKey('I saw', 'teh', 'cat today', 'the');
    await store.add(key);
    const stored = JSON.stringify(mem.data.get(KEY));
    expect(stored).toMatch(/^\{"i[0-9a-z]+":\d+\}$/);
    for (const text of ['teh', 'cat', 'saw', 'the"']) expect(stored).not.toContain(text);
  });

  it('a failed write does not block the next one', async () => {
    const mem = memoryStorage();
    let fail = true;
    const store = createDismissStore({
      area: {
        ...mem.area,
        set: (items) => (fail ? Promise.reject(new Error('quota')) : mem.area.set(items)),
      },
      now: () => START,
    });
    await expect(store.add('ia')).rejects.toThrow('quota');
    fail = false;
    expect(await store.add('ib')).toBe('added');
  });
});
