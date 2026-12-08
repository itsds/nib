// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createLayer } from '../../../src/content/layer';

afterEach(() => {
  document.querySelectorAll('nib-root').forEach((el) => el.remove());
});

describe('createLayer', () => {
  it('OVL-11: one host on <html> with a shadow root and an adopted stylesheet; no <style> in the page', () => {
    const layer = createLayer({ css: '.nib-layer { color: red; }', mode: 'open' });
    expect(layer.host.parentElement).toBe(document.documentElement);
    expect(document.querySelectorAll('nib-root')).toHaveLength(1);
    expect(layer.host.shadowRoot).toBe(layer.root);
    expect(layer.root.adoptedStyleSheets).toHaveLength(1);
    expect(document.querySelectorAll('style')).toHaveLength(0);
    expect(layer.mount.className).toBe('nib-layer');
    layer.setTheme('dark');
    expect(layer.mount.dataset.theme).toBe('dark');
    layer.destroy();
    expect(document.querySelector('nib-root')).toBeNull();
  });

  it('OVL-22: every inline rule on the host is !important, so site !important rules lose', () => {
    const layer = createLayer({ css: '' });
    const rules = (layer.host.getAttribute('style') ?? '')
      .split(';')
      .map((rule) => rule.trim())
      .filter(Boolean);
    expect(rules.length).toBeGreaterThan(5);
    for (const rule of rules) expect(rule).toMatch(/ !important$/);
    for (const needed of ['position: fixed', 'width: 0', 'height: 0', 'pointer-events: none']) {
      expect(rules).toContain(`${needed} !important`);
    }
    // Closed unless asked: page scripts can't reach the UI.
    expect(layer.host.shadowRoot).toBeNull();
    layer.destroy();
  });
});
