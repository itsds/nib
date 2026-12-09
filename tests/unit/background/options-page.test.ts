import { describe, expect, it, vi } from 'vitest';
import { type OptionsPageDeps, createOptionsOpener } from '../../../src/background/options-page';

const PAGE = 'chrome-extension://nib/options.html';

function deps(tabs: Awaited<ReturnType<OptionsPageDeps['tabs']>> = []) {
  return {
    pageUrl: PAGE,
    openOptionsPage: vi.fn(() => Promise.resolve(undefined)),
    tabs: vi.fn(() => Promise.resolve(tabs)),
    show: vi.fn(() => Promise.resolve(undefined)),
    focusWindow: vi.fn(() => Promise.resolve(undefined)),
    create: vi.fn(() => Promise.resolve(undefined)),
  };
}

describe('createOptionsOpener (task 5.5)', () => {
  it("without a section, opens Options the browser's way", async () => {
    const d = deps();
    await createOptionsOpener(d)();
    expect(d.openOptionsPage).toHaveBeenCalledOnce();
    expect(d.create).not.toHaveBeenCalled();
  });

  it('with a section, opens a tab at it', async () => {
    const d = deps([{ documentUrl: 'chrome-extension://nib/popup.html', tabId: 4, windowId: 1 }]);
    await createOptionsOpener(d)('budget');
    expect(d.create).toHaveBeenCalledWith(`${PAGE}#budget`);
    expect(d.show).not.toHaveBeenCalled();
  });

  it('reuses an Options tab that is open, whatever its section, and brings it forward', async () => {
    const d = deps([{ documentUrl: `${PAGE}#key`, tabId: 7, windowId: 2 }]);
    await createOptionsOpener(d)('models');
    expect(d.show).toHaveBeenCalledWith(7, `${PAGE}#models`);
    expect(d.focusWindow).toHaveBeenCalledWith(2);
    expect(d.create).not.toHaveBeenCalled();
  });

  it('opens a new tab when the open pages cannot be listed', async () => {
    const d = deps();
    d.tabs.mockRejectedValueOnce(new Error('no'));
    await createOptionsOpener(d)('key');
    expect(d.create).toHaveBeenCalledWith(`${PAGE}#key`);
  });
});
