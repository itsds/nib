import { describe, expect, it } from 'vitest';
import { type GetOwnContexts, tabAddress, withAddresses } from '../../../src/shared/tab-address';

const PRACTICE = 'chrome-extension://nibid/practice.html';

/** Nib's own page in tab 7; every other tab is a site Chrome hides from Nib. */
const contexts: GetOwnContexts = (tabId) =>
  Promise.resolve(
    tabId === 7
      ? [
          { frameId: 3, documentUrl: 'chrome-extension://nibid/frame.html' },
          { frameId: 0, documentUrl: PRACTICE },
        ]
      : [],
  );

describe('tabAddress', () => {
  it('uses the address Chrome gives', async () => {
    expect(await tabAddress({ id: 1, url: 'https://a.test/' }, contexts)).toBe('https://a.test/');
  });

  it("fills in Nib's own page when Chrome leaves its address out", async () => {
    expect(await tabAddress({ id: 7 }, contexts)).toBe(PRACTICE);
  });

  it('leaves other sites unknown, and survives a failing lookup', async () => {
    expect(await tabAddress({ id: 2 }, contexts)).toBeUndefined();
    expect(await tabAddress({}, contexts)).toBeUndefined();
    expect(await tabAddress({ id: 7 }, () => Promise.reject(new Error('no API')))).toBeUndefined();
  });

  it('fills in a list of tabs', async () => {
    expect(
      await withAddresses([{ id: 7 }, { id: 2 }, { id: 1, url: 'https://a.test/' }], contexts),
    ).toEqual([{ id: 7, url: PRACTICE }, { id: 2 }, { id: 1, url: 'https://a.test/' }]);
  });
});
