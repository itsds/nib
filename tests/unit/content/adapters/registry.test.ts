// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdapterRegistry } from '../../../../src/content/adapters/registry';
import { editable, textarea } from '../../../helpers/fake-editing';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let registry: ReturnType<typeof createAdapterRegistry>;
const onRemoved = vi.fn();

beforeEach(() => {
  onRemoved.mockReset();
  registry = createAdapterRegistry({ mirrorHost: () => document.body, onRemoved });
});

describe('adapter registry', () => {
  it('one adapter per field, of the right kind', () => {
    const area = textarea('a');
    const host = editable('<p>b</p>');
    const first = registry.attach({ el: area, kind: 'textarea' });
    expect(registry.attach({ el: area, kind: 'textarea' })).toBe(first);
    expect(registry.get(area)).toBe(first);
    expect(registry.attach({ el: host, kind: 'contenteditable' }).kind).toBe('contenteditable');
    expect(registry.all()).toHaveLength(2);
    expect(registry.get(document.body)).toBeNull();
  });

  it('FLD-14: several fields, several compose windows: each keeps its own adapter and state', async () => {
    const compose = [editable('<p>first draft</p>'), editable('<p>second draft</p>')];
    const notes = textarea('notes');
    const [one, two] = compose.map((el) => registry.attach({ el, kind: 'contenteditable' }));
    const third = registry.attach({ el: notes, kind: 'textarea' });
    expect(new Set([one, two, third]).size).toBe(3);
    const versions = () => [one, two, third].map((a) => a?.getText().version);
    const before = versions();

    // Typing in one window changes only its own state.
    compose[0]?.querySelector('p')?.append(' more');
    await tick();
    const after = versions();
    expect(after[0]).toBeGreaterThan(before[0] ?? 0);
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(one?.getText().text).toBe('first draft more');
    expect(two?.getText().text).toBe('second draft');

    // Back to a field you used before: the same adapter, not a new one.
    expect(registry.attach({ el: compose[1] as HTMLElement, kind: 'contenteditable' })).toBe(two);

    // Closing one window leaves the others working.
    compose[0]?.remove();
    await tick();
    expect(one?.destroyed).toBe(true);
    expect(two?.destroyed).toBe(false);
    expect(third.destroyed).toBe(false);
    expect(registry.all()).toEqual([two, third]);
  });

  it('passes the live-check option on, and finds the quirk of a rich editor', () => {
    const adapter = registry.attach({ el: textarea('q'), kind: 'input' }, { liveCheck: false });
    expect(adapter.liveCheck()).toEqual({ on: false, reason: 'search' });
    expect(adapter.quirk).toBeNull();
    const host = editable('<p>x</p>');
    host.classList.add('ql-editor');
    expect(registry.attach({ el: host, kind: 'contenteditable' }).quirk?.name).toBe('quill');
    expect(registry.attach({ el: editable('y'), kind: 'contenteditable' }).quirk).toBeNull();
  });

  it('FLD-13: a field that leaves the page has its adapter destroyed', async () => {
    const host = editable('<p>compose</p>');
    const adapter = registry.attach({ el: host, kind: 'contenteditable' });
    const stays = registry.attach({ el: textarea('other'), kind: 'textarea' });
    host.remove();
    await tick();
    expect(adapter.destroyed).toBe(true);
    expect(adapter.signal.aborted).toBe(true);
    expect(adapter.watching()).toBe(0);
    expect(onRemoved).toHaveBeenCalledWith(adapter);
    expect(registry.get(host)).toBeNull();
    expect(registry.all()).toEqual([stays]);
  });

  it('FLD-13: moving a field within one task is not a removal', async () => {
    const area = textarea('moved');
    const adapter = registry.attach({ el: area, kind: 'textarea' });
    const box = document.createElement('div');
    document.body.append(box);
    box.append(area);
    await tick();
    expect(adapter.destroyed).toBe(false);
  });

  it('FLD-21: a re-created editor gets a new adapter; the old one goes', async () => {
    const old = textarea('draft');
    const first = registry.attach({ el: old, kind: 'textarea' });
    const fresh = old.cloneNode(true) as HTMLTextAreaElement;
    old.replaceWith(fresh);
    const second = registry.attach({ el: fresh, kind: 'textarea' });
    await tick();
    expect(first.destroyed).toBe(true);
    expect(second.destroyed).toBe(false);
    expect(registry.all()).toEqual([second]);
  });

  it('FLD-09, FLD-13: a field removed inside a shadow root is noticed too', async () => {
    const shadowHost = document.createElement('div');
    document.body.append(shadowHost);
    const root = shadowHost.attachShadow({ mode: 'open' });
    const area = document.createElement('textarea');
    root.append(area);
    const adapter = registry.attach({ el: area, kind: 'textarea' });
    area.remove();
    await tick();
    expect(adapter.destroyed).toBe(true);
  });

  it('starts watching again after every adapter is gone', async () => {
    const first = textarea('one');
    registry.attach({ el: first, kind: 'textarea' });
    first.remove();
    await tick();
    expect(registry.all()).toEqual([]);
    const second = textarea('two');
    const adapter = registry.attach({ el: second, kind: 'textarea' });
    second.remove();
    await tick();
    expect(adapter.destroyed).toBe(true);
  });

  it('destroyAll destroys every adapter (the site was turned off)', () => {
    const adapters = [
      registry.attach({ el: textarea('a'), kind: 'textarea' }),
      registry.attach({ el: editable('b'), kind: 'contenteditable' }),
    ];
    registry.destroyAll();
    expect(adapters.every((a) => a.destroyed)).toBe(true);
    expect(registry.all()).toEqual([]);
    expect(onRemoved).not.toHaveBeenCalled();
  });
});
