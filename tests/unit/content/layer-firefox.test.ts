// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLayer } from '../../../src/content/layer';

afterEach(() => {
  vi.unstubAllGlobals();
  document.querySelectorAll('nib-root').forEach((el) => el.remove());
});

/** The `<style>` elements inside the layer's shadow root. */
function stylesIn(root: ShadowRoot): string[] {
  return [...root.querySelectorAll('style')].map((style) => style.textContent ?? '');
}

describe('the layer in Firefox (task 6a.6)', () => {
  it("FFX-07: when a constructed sheet can't be made through Firefox's Xray wrappers, the rules go in a <style> in Nib's shadow root", () => {
    vi.stubGlobal(
      'CSSStyleSheet',
      class {
        replaceSync(): void {
          throw new Error('Accessing from Xray wrapper is not supported.');
        }
      },
    );
    const css = '.nib-layer { color: red; }';
    const layer = createLayer({ css, mode: 'open' });
    expect(layer.mount.dataset.styles).toBe('element');
    expect(stylesIn(layer.root)).toEqual([css]);
    // Nothing in the page itself.
    expect(document.querySelectorAll('style')).toHaveLength(0);
    layer.destroy();
  });

  it('FFX-07: when adopting the sheet silently does nothing, the same fallback applies', () => {
    const proto = Object.getPrototypeOf(
      document.createElement('div').attachShadow({ mode: 'open' }),
    ) as ShadowRoot;
    const get = vi.spyOn(proto, 'adoptedStyleSheets', 'get').mockReturnValue([]);
    const set = vi.spyOn(proto, 'adoptedStyleSheets', 'set').mockImplementation(() => undefined);
    try {
      const layer = createLayer({ css: '.nib-layer { color: blue; }', mode: 'open' });
      expect(layer.mount.dataset.styles).toBe('element');
      expect(stylesIn(layer.root)).toEqual(['.nib-layer { color: blue; }']);
      layer.destroy();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it('OVL-11: where adopting works, as in Chrome, there is no <style> at all', () => {
    const layer = createLayer({ css: '.nib-layer { color: green; }', mode: 'open' });
    expect(layer.mount.dataset.styles).toBe('adopted');
    expect(stylesIn(layer.root)).toEqual([]);
    layer.destroy();
  });
});
