// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { deepActiveElement, editingHost, eventTarget } from '../../../src/content/fields/detect';
import {
  type LayoutProbe,
  MIN_FIELD_PX,
  eligibility,
} from '../../../src/content/fields/eligibility';

/** A layout probe: every element is 300×40, visible and opaque unless a test says otherwise. */
function probe(
  overrides: Map<
    Element,
    Partial<{ width: number; height: number; display: string; visibility: string; opacity: string }>
  > = new Map(),
): LayoutProbe {
  return {
    rect: (el) => ({ width: 300, height: 40, ...overrides.get(el) }),
    style: (el) => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      ...overrides.get(el),
    }),
  };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  parent: Element = document.body,
) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.append(node);
  return node;
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('field eligibility', () => {
  it('FLD-01: a plain textarea is supported', () => {
    expect(eligibility(el('textarea'), probe())).toEqual({
      ok: true,
      kind: 'textarea',
      liveCheck: true,
    });
  });

  it('FLD-02: text inputs and search boxes support rewrite; search boxes skip live checks', () => {
    expect(eligibility(el('input'), probe())).toEqual({ ok: true, kind: 'input', liveCheck: true });
    expect(eligibility(el('input', { type: 'text' }), probe())).toMatchObject({
      ok: true,
      liveCheck: true,
    });
    expect(eligibility(el('input', { type: 'search' }), probe())).toEqual({
      ok: true,
      kind: 'input',
      liveCheck: false,
    });
    expect(eligibility(el('input', { type: 'text', role: 'searchbox' }), probe())).toMatchObject({
      ok: true,
      liveCheck: false,
    });
  });

  it.each([
    'password',
    'email',
    'url',
    'tel',
    'number',
    'date',
    'hidden',
    'checkbox',
    'datetime-local',
  ])('FLD-03: <input type=%s> is never read', (type) => {
    expect(eligibility(el('input', { type }), probe())).toEqual({ ok: false, reason: 'sensitive' });
  });

  it.each([
    'cc-number',
    'cc-csc',
    'billing cc-exp',
    'one-time-code',
    'current-password',
    'new-password',
    'section-x shipping cc-name',
  ])('FLD-04: autocomplete="%s" is never read, in any field type', (autocomplete) => {
    expect(eligibility(el('input', { autocomplete }), probe())).toEqual({
      ok: false,
      reason: 'sensitive',
    });
    expect(eligibility(el('textarea', { autocomplete }), probe())).toEqual({
      ok: false,
      reason: 'sensitive',
    });
    expect(eligibility(el('div', { contenteditable: 'true', autocomplete }), probe())).toEqual({
      ok: false,
      reason: 'sensitive',
    });
  });

  it('FLD-04: an ordinary autocomplete value is fine', () => {
    expect(eligibility(el('input', { autocomplete: 'name' }), probe())).toMatchObject({ ok: true });
  });

  it('FLD-05: contenteditable "true", "", "plaintext-only" and role=textbox editors are supported', () => {
    expect(eligibility(el('div', { contenteditable: 'true' }), probe())).toEqual({
      ok: true,
      kind: 'contenteditable',
      liveCheck: true,
    });
    // contenteditable="" is covered in E2E: happy-dom doesn't treat it as editable.
    expect(eligibility(el('div', { contenteditable: 'plaintext-only' }), probe())).toMatchObject({
      ok: true,
    });
    expect(
      eligibility(el('div', { contenteditable: 'true', role: 'textbox' }), probe()),
    ).toMatchObject({ ok: true });
    expect(eligibility(el('div', { role: 'textbox' }), probe())).toEqual({
      ok: false,
      reason: 'not-editable',
    });
    expect(eligibility(el('div'), probe())).toEqual({ ok: false, reason: 'not-editable' });
  });

  it('FLD-06: readonly, disabled, aria-readonly and aria-disabled fields are skipped', () => {
    expect(eligibility(el('textarea', { readonly: '' }), probe())).toEqual({
      ok: false,
      reason: 'read-only',
    });
    expect(eligibility(el('textarea', { disabled: '' }), probe())).toEqual({
      ok: false,
      reason: 'read-only',
    });
    expect(eligibility(el('input', { readonly: '' }), probe())).toEqual({
      ok: false,
      reason: 'read-only',
    });
    expect(
      eligibility(el('div', { contenteditable: 'true', 'aria-readonly': 'true' }), probe()),
    ).toEqual({ ok: false, reason: 'read-only' });
    expect(
      eligibility(el('div', { contenteditable: 'true', 'aria-disabled': 'true' }), probe()),
    ).toEqual({ ok: false, reason: 'read-only' });
    expect(
      eligibility(el('div', { contenteditable: 'true', 'aria-readonly': 'false' }), probe()),
    ).toMatchObject({ ok: true });
  });

  it('FLD-07: hidden, transparent and tiny fields are skipped', () => {
    const cases: [string, object][] = [
      ['display none', { display: 'none' }],
      ['visibility hidden', { visibility: 'hidden' }],
      ['visibility collapse', { visibility: 'collapse' }],
      ['opacity 0', { opacity: '0' }],
      ['too narrow', { width: MIN_FIELD_PX.width - 1 }],
      ['too short', { height: MIN_FIELD_PX.height - 1 }],
    ];
    for (const [, override] of cases) {
      const field = el('textarea');
      expect(eligibility(field, probe(new Map([[field, override]])))).toEqual({
        ok: false,
        reason: 'hidden',
      });
    }
  });

  it('FLD-07: a field inside a transparent ancestor is skipped', () => {
    const wrapper = el('div');
    const field = el('textarea', {}, wrapper);
    expect(eligibility(field, probe(new Map([[wrapper, { opacity: '0' }]])))).toEqual({
      ok: false,
      reason: 'hidden',
    });
    expect(eligibility(field, probe(new Map([[wrapper, { opacity: '0.4' }]])))).toMatchObject({
      ok: true,
    });
  });

  it('FLD-08: CodeMirror, Monaco and Ace editors are skipped', () => {
    for (const cls of ['cm-editor', 'CodeMirror', 'monaco-editor', 'ace_editor']) {
      const editor = el('div', { class: cls });
      expect(eligibility(el('textarea', {}, editor), probe())).toEqual({
        ok: false,
        reason: 'code-editor',
      });
      expect(eligibility(el('div', { contenteditable: 'true' }, editor), probe())).toEqual({
        ok: false,
        reason: 'code-editor',
      });
    }
  });

  it('FLD-08: data-gramm="false", data-gramm_editor="false" and data-enable-grammarly="false" opt out, here or on an ancestor', () => {
    for (const attr of ['data-gramm', 'data-gramm_editor', 'data-enable-grammarly']) {
      expect(eligibility(el('textarea', { [attr]: 'false' }), probe())).toEqual({
        ok: false,
        reason: 'opted-out',
      });
      const wrapper = el('div', { [attr]: 'false' });
      expect(eligibility(el('textarea', {}, wrapper), probe())).toEqual({
        ok: false,
        reason: 'opted-out',
      });
      expect(eligibility(el('textarea', { [attr]: 'true' }), probe())).toMatchObject({ ok: true });
    }
  });

  it('FLD-17: spellcheck="false" is respected on <input> and ignored for the main editor', () => {
    expect(eligibility(el('input', { spellcheck: 'false' }), probe())).toEqual({
      ok: false,
      reason: 'opted-out',
    });
    expect(eligibility(el('textarea', { spellcheck: 'false' }), probe())).toMatchObject({
      ok: true,
    });
    expect(
      eligibility(el('div', { contenteditable: 'true', spellcheck: 'false' }), probe()),
    ).toMatchObject({ ok: true });
  });

  it("Nib's own UI is never a field", () => {
    const host = el('nib-root' as 'div');
    expect(eligibility(el('textarea', {}, host), probe())).toEqual({ ok: false, reason: 'nib' });
  });

  it('PRV-02: sensitive fields are refused before their layout is even read', () => {
    const reads: Element[] = [];
    const watching: LayoutProbe = {
      rect: (e) => (reads.push(e), { width: 300, height: 40 }),
      style: (e) => (reads.push(e), { display: 'block', visibility: 'visible', opacity: '1' }),
    };
    eligibility(el('input', { type: 'password' }), watching);
    eligibility(el('input', { autocomplete: 'one-time-code' }), watching);
    expect(reads).toEqual([]);
  });
});

describe('field detection', () => {
  it('FLD-15: the outermost contenteditable host is the field', () => {
    const outer = el('div', { contenteditable: 'true' });
    const inner = el('p', {}, outer);
    const nested = el('span', { contenteditable: 'true' }, inner);
    nested.textContent = 'hi';
    expect(editingHost(nested)).toBe(outer);
    expect(editingHost(nested.firstChild)).toBe(outer);
    expect(editingHost(inner)).toBe(outer);
  });

  it('textareas and inputs are their own host; other elements have none', () => {
    const area = el('textarea');
    expect(editingHost(area)).toBe(area);
    expect(editingHost(el('div'))).toBeNull();
    expect(editingHost(null)).toBeNull();
    expect(editingHost(window)).toBeNull();
  });

  it('FLD-09: the real target comes from composedPath, inside open shadow roots', () => {
    const host = el('div');
    const root = host.attachShadow({ mode: 'open' });
    const area = document.createElement('textarea');
    root.append(area);
    let seen: EventTarget | null = null;
    document.addEventListener('focusin', (e) => (seen = eventTarget(e)), {
      once: true,
      capture: true,
    });
    area.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(seen).toBe(area);
  });

  it('deepActiveElement follows open shadow roots', () => {
    const host = el('div');
    const root = host.attachShadow({ mode: 'open' });
    const area = document.createElement('textarea');
    root.append(area);
    area.focus();
    expect(deepActiveElement()).toBe(area);
  });
});
