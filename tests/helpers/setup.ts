import { beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

// Every test starts with empty fake chrome.storage and no listeners.
beforeEach(() => {
  fakeBrowser.reset();
});
