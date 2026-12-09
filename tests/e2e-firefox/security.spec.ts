import { serveFixtures } from '../e2e/sites';
import { expect, test } from './fixtures';
import { MOCK_KEY, openSite } from './helpers';

/**
 * PLAN 3.10 in Firefox (task 6a.9). Firefox has no
 * `storage.local.setAccessLevel`, so content scripts can read storage.local:
 * the key must not be there (FFX-01), and nothing a content script can
 * reach may hold it (PRV-03).
 */

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

test("FFX-01, PRV-03: the key is in the extension's IndexedDB, never in storage.local; a content script finds it nowhere", async ({
  context,
  nib,
  serviceWorker,
  setScenario,
}) => {
  const page = await openSite({ context, nib, serviceWorker, setScenario }, 'chat');
  // The key is saved (openSite saves one) and works for the background.
  expect((await nib.request<{ state: string }>({ type: 'key.status' })).state).not.toBe('missing');
  const local = await nib.background(async () => Object.keys(await chrome.storage.local.get(null)));
  expect(local).not.toContain('nib.secret.apiKey');
  // It is in the extension's own IndexedDB.
  const stored = await nib.background(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const open = indexedDB.open('nib.secret');
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const get = open.result.transaction('kv').objectStore('kv').get('nib.secret.apiKey');
          get.onsuccess = () => {
            open.result.close();
            resolve(typeof get.result === 'string' && get.result.length > 0);
          };
          get.onerror = () => reject(get.error ?? new Error('read failed'));
        };
      }),
  );
  expect(stored).toBe(true);

  // Code in the content scripts' world, where a bug or a compromised dependency would run.
  const found = await nib.background(
    async (url: string, key: string) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => t.url === url);
      if (tab?.id === undefined) throw new Error('no tab');
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: async (secret: string) => {
          const g = globalThis as unknown as {
            browser: {
              storage: {
                local: { get(k: null): Promise<Record<string, unknown>> };
                session?: { get(k: null): Promise<Record<string, unknown>> };
              };
            };
          };
          const seen: string[] = [];
          const local = await g.browser.storage.local.get(null);
          seen.push(...Object.keys(local));
          const values = JSON.stringify(local);
          let session = 'unavailable';
          try {
            if (g.browser.storage.session) {
              session = `read ${Object.keys(await g.browser.storage.session.get(null)).length} keys`;
            }
          } catch (error) {
            session = `refused: ${String(error)}`;
          }
          // The page origin's IndexedDB, which is all a content script can open: not Nib's.
          const pageDb = await new Promise<string>((resolve) => {
            const open = indexedDB.open('nib.secret');
            open.onsuccess = () => {
              const names = [...open.result.objectStoreNames];
              open.result.close();
              indexedDB.deleteDatabase('nib.secret');
              resolve(names.length === 0 ? 'empty' : names.join(','));
            };
            open.onerror = () => resolve('refused');
          });
          return { keys: seen, hasKey: values.includes(secret), session, pageDb };
        },
        args: [key],
      });
      return frame?.result as { keys: string[]; hasKey: boolean; session: string; pageDb: string };
    },
    page.url(),
    MOCK_KEY,
  );
  expect(found.keys).not.toContain('nib.secret.apiKey');
  expect(found.hasKey).toBe(false);
  expect(found.session).not.toMatch(/^read [1-9]/);
  expect(found.pageDb).not.toContain('kv');
});
