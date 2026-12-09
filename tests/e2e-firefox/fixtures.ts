import {
  type BrowserContext,
  type Page,
  type Worker,
  test as base,
  expect,
  firefox,
} from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { MockScenarioInput } from '../../src/engine/mock';
import { type FakeLanguageTool, startFakeLanguageTool } from '../e2e/languagetool-server';
import { RdpClient, evaluate, run } from './rdp';

/**
 * The Firefox E2E (docs/PLAN.md task 6a.9). Each test gets a fresh Firefox
 * profile (Playwright's Firefox) with Firefox's debugger server on, and the
 * E2E build (`npm run build:firefox:e2e`, MockEngine) installed as a
 * temporary add-on over the Remote Debugging Protocol. Nothing reaches the
 * network: the mock engine and the fake LanguageTool server answer.
 *
 * Playwright drives the fixture pages as in Chrome. Nib's background is
 * reached through the debugger: `nib.background(fn, …args)` runs `fn` there,
 * and `serviceWorker` wraps it in the shape of Playwright's Worker, so the
 * Chrome E2E helpers (tests/e2e) work unchanged. Their functions use
 * `chrome.*`, which Firefox provides too.
 */

export const EXTENSION_PATH = path.resolve(
  import.meta.dirname,
  '../..',
  process.env.NIB_FIREFOX_EXTENSION_DIR ?? '.output/firefox-mv3-e2e',
);
export const GECKO_ID = 'nib@itsds';
/** Fixed through `extensions.webextensions.uuids`, so Nib's pages have known addresses. */
export const UUID = 'c0ffee00-6a09-4e2e-8f1a-000000000001';
export const EXTENSION_ORIGIN = `moz-extension://${UUID}`;

type Fn<A extends unknown[], T> = (...args: A) => T | Promise<T>;

export interface Nib {
  rdp: RdpClient;
  /** Run `fn` in Nib's background (its event page) and return its JSON result. */
  background<A extends unknown[], T>(fn: Fn<A, T>, ...args: A): Promise<T>;
  /** Run `fn` with Firefox's own privileges (the parent process), as about:addons does. */
  parent<A extends unknown[], T>(fn: Fn<A, T>, ...args: A): Promise<T>;
  /** Send a request as Nib's options page does (`site.toggle`, `key.set`, …). */
  request<T>(message: object): Promise<T>;
  /** Give Nib access to a match pattern, as about:addons → Permissions does (FFX-04). */
  grant(pattern: string): Promise<void>;
  /** Take it away again (EXT-04, FFX-04). */
  revoke(pattern: string): Promise<void>;
  /**
   * Stop the event page, as about:debugging's "Terminate background script"
   * does (FFX-02). Firefox may put that off while the page is busy; `force`
   * stops it anyway, as a crash of the extension's process would.
   */
  terminate(options?: { force?: boolean }): Promise<void>;
  /** Errors Firefox reported from Nib's scripts so far: the background, pages and content scripts. */
  errors(): Promise<string[]>;
}

interface Fixtures {
  /** Uncaught errors in the fixture pages. */
  pageErrors: string[];
  debuggerPort: number;
  /** The Firefox profile's folder, fresh for each test. */
  profile: string;
  context: BrowserContext;
  nib: Nib;
  /** Nib's background, shaped like Playwright's Worker for the Chrome helpers. */
  serviceWorker: Worker;
  setScenario: (scenario: MockScenarioInput) => Promise<void>;
  mockCalls: () => Promise<string[]>;
  languageTool: FakeLanguageTool;
}

/** The actors this test uses: the add-on's descriptor and the two consoles. */
async function connect(port: number) {
  const rdp = await RdpClient.connect(port);
  const root = await rdp.request('root', 'getRoot');
  const addonsActor = root.addonsActor;
  if (typeof addonsActor !== 'string') throw new Error('Firefox offers no addons actor');

  const installed = await rdp.request(addonsActor, 'installTemporaryAddon', {
    addonPath: EXTENSION_PATH,
    openDevTools: false,
  });
  const addon = installed.addon as { id?: string } | undefined;
  expect(addon?.id, 'the E2E build installs as a temporary add-on').toBe(GECKO_ID);

  const listed = await rdp.request('root', 'listAddons', { iconDataURL: false });
  const descriptor = (listed.addons as { id: string; actor: string }[]).find(
    (a) => a.id === GECKO_ID,
  );
  if (!descriptor) throw new Error('Nib is not in the add-on list');

  // Nib's documents (the background page, its other pages) as debugging
  // targets, kept up to date: Firefox's watcher announces each one as it
  // comes and goes, the background page again after each restart.
  const targets = new Map<string, Frame>();
  let watcher = '';
  rdp.onEvent((packet) => {
    if (packet.from !== watcher) return;
    const form = packet.target as { actor?: unknown; consoleActor?: unknown; url?: unknown };
    if (typeof form?.actor !== 'string') return;
    if (packet.type === 'target-available-form' && typeof form.consoleActor === 'string') {
      targets.set(form.actor, {
        console: form.consoleActor,
        url: typeof form.url === 'string' ? form.url : '',
      });
    } else if (packet.type === 'target-destroyed-form') {
      targets.delete(form.actor);
    }
  });
  const watcherForm = await rdp.request(descriptor.actor, 'getWatcher', {
    isServerTargetSwitchingEnabled: true,
    isPopupDebuggingEnabled: false,
  });
  if (typeof watcherForm.actor !== 'string') {
    throw new Error(`no watcher for Nib: ${JSON.stringify(watcherForm).slice(0, 300)}`);
  }
  watcher = watcherForm.actor;
  await rdp.request(watcher, 'watchTargets', { targetType: 'frame' });

  const processes = await rdp.request('root', 'getProcess', { id: 0 });
  const processActor = (processes.processDescriptor as { actor: string }).actor;
  const parentTarget = await rdp.request(processActor, 'getTarget');
  const parentForm = (parentTarget.process ?? parentTarget.form) as { consoleActor: string };
  return { rdp, descriptor: descriptor.actor, targets, parentConsole: parentForm.consoleActor };
}

/** A document of Nib's that the debugger can evaluate in. */
interface Frame {
  console: string;
  url: string;
}

function createNib(
  rdp: RdpClient,
  descriptor: string,
  targets: Map<string, Frame>,
  parentConsole: string,
): Nib {
  const parent: Nib['parent'] = (fn, ...args) => run(rdp, parentConsole, fn.toString(), args);

  async function wake(): Promise<void> {
    await parent(async (id: string) => {
      const extension = (
        globalThis as unknown as {
          WebExtensionPolicy: {
            getByID(i: string): { extension?: { wakeupBackground?: () => Promise<void> } } | null;
          };
        }
      ).WebExtensionPolicy.getByID(id)?.extension;
      await Promise.race([
        extension?.wakeupBackground?.(),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
      return true;
    }, GECKO_ID).catch(() => false);
  }

  // The background page's console, found again after the event page restarts.
  let where: string | null = null;
  const seen: string[] = [];

  async function isBackground(console: string): Promise<boolean> {
    return evaluate(rdp, console, "typeof globalThis.nibTestRequest === 'function'")
      .then((value) => value === true)
      .catch((error: unknown) => {
        seen.push(`probe ${console}: ${String(error)}`);
        return false;
      });
  }

  async function backgroundConsole(): Promise<string> {
    if (where !== null && (await isBackground(where))) return where;
    where = null;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      // The generated background page first, newest first; then any other.
      const frames = [...targets.values()].reverse();
      frames.sort(
        (a, b) => Number(b.url.includes('background')) - Number(a.url.includes('background')),
      );
      for (const frame of frames) {
        if (await isBackground(frame.console)) {
          where = frame.console;
          return where;
        }
      }
      seen.push(`targets: ${JSON.stringify(frames.map((f) => f.url))}`);
      await wake();
      await sleep(250);
    }
    throw new Error(`Nib's background never came up. Seen:\n${seen.slice(-6).join('\n')}`);
  }

  // The Chrome helpers' functions use `chrome.*` with promises; give them
  // Firefox's `browser.*`, which has the same shape (and always promises).
  const background: Nib['background'] = async (fn, ...args) => {
    const actor = await backgroundConsole();
    const body = `async (...args) => {
      const chrome = globalThis.browser ?? globalThis.chrome;
      return (${fn.toString()})(...args);
    }`;
    return run(rdp, actor, body, args);
  };

  return {
    rdp,
    background,
    parent,
    async request<T>(message: object): Promise<T> {
      const envelope = await background(
        (m: object) =>
          (
            globalThis as unknown as {
              nibTestRequest(x: object): Promise<{ ok: boolean; data?: unknown; code?: string }>;
            }
          ).nibTestRequest(m),
        message,
      );
      if (!envelope?.ok) throw new Error(`request failed: ${envelope?.code ?? 'ignored'}`);
      return envelope.data as T;
    },
    async grant(pattern) {
      await parent(
        async (id: string, origin: string) => {
          const g = globalThis as unknown as {
            ChromeUtils: { importESModule(url: string): Record<string, unknown> };
            WebExtensionPolicy: { getByID(i: string): { extension?: unknown } | null };
          };
          const { ExtensionPermissions } = g.ChromeUtils.importESModule(
            'resource://gre/modules/ExtensionPermissions.sys.mjs',
          ) as {
            ExtensionPermissions: {
              add(
                i: string,
                p: { permissions: string[]; origins: string[] },
                e: unknown,
              ): Promise<void>;
            };
          };
          await ExtensionPermissions.add(
            id,
            { permissions: [], origins: [origin] },
            g.WebExtensionPolicy.getByID(id)?.extension,
          );
          return true;
        },
        GECKO_ID,
        pattern,
      );
      await expect
        .poll(() =>
          background((p: string) => chrome.permissions.contains({ origins: [p] }), pattern),
        )
        .toBe(true);
    },
    async revoke(pattern) {
      await parent(
        async (id: string, origin: string) => {
          const g = globalThis as unknown as {
            ChromeUtils: { importESModule(url: string): Record<string, unknown> };
            WebExtensionPolicy: { getByID(i: string): { extension?: unknown } | null };
          };
          const { ExtensionPermissions } = g.ChromeUtils.importESModule(
            'resource://gre/modules/ExtensionPermissions.sys.mjs',
          ) as {
            ExtensionPermissions: {
              remove(
                i: string,
                p: { permissions: string[]; origins: string[] },
                e: unknown,
              ): Promise<void>;
            };
          };
          await ExtensionPermissions.remove(
            id,
            { permissions: [], origins: [origin] },
            g.WebExtensionPolicy.getByID(id)?.extension,
          );
          return true;
        },
        GECKO_ID,
        pattern,
      );
    },
    async terminate(options = {}) {
      if (options.force) {
        await parent(async (id: string) => {
          const extension = (
            globalThis as unknown as {
              WebExtensionPolicy: {
                getByID(i: string): {
                  extension?: {
                    terminateBackground(o: {
                      ignoreDevToolsAttached: boolean;
                      disableResetIdleForTest: boolean;
                    }): Promise<void>;
                  };
                } | null;
              };
            }
          ).WebExtensionPolicy.getByID(id)?.extension;
          if (!extension) throw new Error('Nib is not running');
          await extension.terminateBackground({
            ignoreDevToolsAttached: true,
            disableResetIdleForTest: true,
          });
          return true;
        }, GECKO_ID);
      } else {
        await rdp.request(descriptor, 'terminateBackgroundScript');
      }
      where = null;
    },
    async errors() {
      return parent(() => (globalThis as unknown as { __nibErrors?: string[] }).__nibErrors ?? []);
    },
  };
}

/** Collect Firefox's script errors from Nib's own files (every process reports them here). */
function watchErrors(uuid: string) {
  const g = globalThis as unknown as {
    Services: { console: { registerListener(l: unknown): void } };
    ChromeUtils: { generateQI(i: string[]): unknown };
    Ci: { nsIScriptError: { warningFlag: number; infoFlag: number } };
    __nibErrors?: string[];
  };
  const errors: string[] = [];
  g.__nibErrors = errors;
  const ScriptError = g.Ci.nsIScriptError as unknown as {
    new (): unknown;
    warningFlag: number;
    infoFlag: number;
  };
  g.Services.console.registerListener({
    QueryInterface: g.ChromeUtils.generateQI(['nsIConsoleListener']),
    observe(message: {
      flags?: number;
      sourceName?: string;
      lineNumber?: number;
      errorMessage?: string;
    }) {
      if (!(message instanceof (ScriptError as unknown as new () => object))) return;
      if ((message.flags ?? 0) & (ScriptError.warningFlag | ScriptError.infoFlag)) return;
      const where = message.sourceName ?? '';
      if (!where.includes(uuid)) return;
      errors.push(`${where}:${message.lineNumber ?? 0}: ${message.errorMessage ?? ''}`);
    },
  });
  return true;
}

export const test = base.extend<Fixtures>({
  // Playwright reads fixture dependencies from this destructuring, so it must stay an object pattern.
  // eslint-disable-next-line no-empty-pattern
  pageErrors: async ({}, use) => {
    const errors: string[] = [];
    await use(errors);
    expect(errors, 'uncaught errors in the pages').toEqual([]);
  },

  // eslint-disable-next-line no-empty-pattern
  debuggerPort: async ({}, use, testInfo) => {
    await use(6100 + testInfo.workerIndex);
  },

  // eslint-disable-next-line no-empty-pattern
  profile: async ({}, use) => {
    const profile = await mkdtemp(path.join(os.tmpdir(), 'nib-firefox-'));
    await use(profile);
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  },

  context: async ({ pageErrors, debuggerPort, profile }, use) => {
    const context = await firefox.launchPersistentContext(profile, {
      args: ['--start-debugger-server', String(debuggerPort)],
      firefoxUserPrefs: {
        'devtools.debugger.remote-enabled': true,
        'devtools.debugger.prompt-connection': false,
        'devtools.chrome.enabled': true,
        'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
        // The tests stop the event page themselves (FFX-02); no surprise stops meanwhile.
        'extensions.background.idle.timeout': 3_600_000,
        // Access is given through the debugger, as about:addons does; never a prompt.
        'extensions.webextOptionalPermissionPrompts': false,
      },
    });
    const watch = (page: Page) => {
      page.on('pageerror', (error) => pageErrors.push(`${page.url()}: ${error.message}`));
    };
    context.pages().forEach(watch);
    context.on('page', watch);
    await use(context);
    await context.close();
  },

  nib: async ({ context, debuggerPort }, use) => {
    void context;
    const { rdp, descriptor, targets, parentConsole } = await connect(debuggerPort);
    const nib = createNib(rdp, descriptor, targets, parentConsole);
    await nib.parent(watchErrors, UUID);
    await use(nib);
    const errors = await nib
      .errors()
      .catch((error: unknown) => [`errors unreadable: ${String(error)}`]);
    rdp.close();
    expect(errors, "errors from Nib's scripts").toEqual([]);
  },

  serviceWorker: async ({ nib }, use) => {
    const worker = {
      evaluate: <T, A>(fn: (arg: A) => T | Promise<T>, arg?: A) => nib.background(fn, arg as A),
      url: () => `${EXTENSION_ORIGIN}/_generated_background_page.html`,
      on: () => worker,
    };
    await use(worker as unknown as Worker);
  },

  setScenario: async ({ nib }, use) => {
    await use(async (scenario) => {
      await nib.background(
        (value: unknown) => chrome.storage.local.set({ 'nib.mock.scenario': value }),
        scenario,
      );
    });
  },

  mockCalls: async ({ nib }, use) => {
    await use(() =>
      nib.background(async () => {
        const stored = (await chrome.storage.local.get('nib.mock.calls'))['nib.mock.calls'];
        return Array.isArray(stored) ? stored.map((c: { method: string }) => c.method) : [];
      }),
    );
  },

  // eslint-disable-next-line no-empty-pattern
  languageTool: async ({}, use) => {
    const server = await startFakeLanguageTool();
    await use(server);
    await server.close();
  },
});

export { expect };
