import { describe, expect, it } from 'vitest';
import { createHandlers } from '../../../src/background/handlers';
import { PENDING_MS, createPendingSites } from '../../../src/background/pending-sites';
import { memoryStorage } from '../../helpers/memory-storage';

const GMAIL = 'https://mail.google.com';

describe('sites waiting for access from the popup (task 6a.4)', () => {
  it('FFX-03: a site noted by the popup is turned on when access to it is given', async () => {
    const mem = memoryStorage();
    const pending = createPendingSites(mem.area);
    await pending.note(GMAIL);
    expect(await pending.take(['https://example.com/*'])).toEqual([]);
    expect(await pending.take(['https://mail.google.com/*'])).toEqual([GMAIL]);
    // Taken once only.
    expect(await pending.take(['https://mail.google.com/*'])).toEqual([]);
  });

  it('FFX-04: access given in about:addons, with nothing noted, turns nothing on', async () => {
    const pending = createPendingSites(memoryStorage().area);
    expect(await pending.take(['https://mail.google.com/*', '<all_urls>'])).toEqual([]);
  });

  it('FFX-04: all websites given in about:addons turns on only the site you chose', async () => {
    const pending = createPendingSites(memoryStorage().area);
    await pending.note(GMAIL);
    expect(await pending.take(['https://*/*', 'http://*/*'])).toEqual([]);
    expect(await pending.take(['https://mail.google.com/*'])).toEqual([GMAIL]);
  });

  it('FFX-03: a note older than a few minutes is forgotten', async () => {
    let now = 1_000_000;
    const pending = createPendingSites(memoryStorage().area, () => now);
    await pending.note(GMAIL);
    now += PENDING_MS + 1;
    expect(await pending.take(['https://mail.google.com/*'])).toEqual([]);
  });

  it('FFX-02: notes survive the event page stopping (storage.session), and damaged ones are ignored', async () => {
    const mem = memoryStorage({ 'nib.pendingSites': { 'https://x.example': 'soon' } });
    await createPendingSites(mem.area).note(GMAIL);
    const fresh = createPendingSites(mem.area);
    expect(await fresh.take(['https://x.example/*', 'https://mail.google.com/*'])).toEqual([GMAIL]);
    const junk = memoryStorage({ 'nib.pendingSites': 'junk' });
    expect(await createPendingSites(junk.area).take(['https://mail.google.com/*'])).toEqual([]);
  });

  it('FFX-03: the popup notes a site through site.intent', async () => {
    const mem = memoryStorage();
    const pending = createPendingSites(mem.area);
    const handlers = createHandlers({
      pendingSites: pending,
    } as unknown as Parameters<typeof createHandlers>[0]);
    await expect(
      handlers['site.intent']?.({ type: 'site.intent', origin: GMAIL }, {} as never),
    ).resolves.toEqual({ noted: true });
    expect(await pending.take(['https://mail.google.com/*'])).toEqual([GMAIL]);
  });
});
