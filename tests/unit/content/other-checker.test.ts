// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { otherChecker, otherCheckerNotice } from '../../../src/content/fields/other-checker';

/** FLD-20 (task 2.13): another checker is found from the DOM alone. */

beforeEach(() => {
  document.body.replaceChildren();
  for (const root of [document.documentElement, document.body]) {
    for (const name of root.getAttributeNames()) root.removeAttribute(name);
  }
});

describe('FLD-20: another checker on the page', () => {
  it('finds nothing on a plain page, or one that only opts fields out of Grammarly', () => {
    const field = document.createElement('textarea');
    field.setAttribute('data-gramm', 'false');
    document.body.append(field);
    expect(otherChecker()).toBeNull();
  });

  it('finds Grammarly from the attributes it puts on the page', () => {
    document.body.setAttribute('data-new-gr-c-s-check-loaded', '14.1');
    expect(otherChecker()).toBe('Grammarly');
    document.body.removeAttribute('data-new-gr-c-s-check-loaded');
    document.documentElement.setAttribute('data-gr-ext-installed', '');
    expect(otherChecker()).toBe('Grammarly');
  });

  it('finds Grammarly from its elements, without looking inside them', () => {
    const el = document.createElement('grammarly-desktop-integration');
    el.dataset.secret = 'never read';
    document.body.append(el);
    expect(otherChecker()).toBe('Grammarly');
  });

  it('finds LanguageTool too', () => {
    document.documentElement.setAttribute('data-lt-installed', 'true');
    expect(otherChecker()).toBe('LanguageTool');
    document.documentElement.removeAttribute('data-lt-installed');
    document.body.append(document.createElement('lt-toolbar'));
    expect(otherChecker()).toBe('LanguageTool');
  });

  it('says what to do, and that Nib keeps working', () => {
    expect(otherCheckerNotice('Grammarly')).toMatch(
      /^Grammarly is also checking this page.*turning one of them off for this site.*Nib keeps working/,
    );
  });
});
