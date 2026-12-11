import { type ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

/**
 * Drives the scripted tray (`helper/cmd/nib-fake-tray`): the real tray,
 * socket, hub and flow, with the system faked. One JSON command per line on
 * its stdin, one JSON event per line on its stdout.
 */

const EXE = process.platform === 'win32' ? '.exe' : '';
const HELPER_DIR = path.resolve(import.meta.dirname, '../../.output/helper-e2e');
/** The real helper: the bridge the browser starts, and the CLI that sets it up. */
export const NIB_HELPER = path.join(HELPER_DIR, `nib-helper${EXE}`);
const FAKE_TRAY = path.join(HELPER_DIR, `nib-fake-tray${EXE}`);

/** The app in front: its selection (and its whole text), and the clipboard before. */
export interface DesktopScript {
  selection: string;
  document?: string;
  clipboard?: Record<string, string>;
  password?: boolean;
  secureInput?: boolean;
  ignoreKeys?: boolean;
  readOnly?: boolean;
  /** Another window is in front when the helper pastes (DSK-15). */
  switch?: boolean;
}

/** How the helper's windows are answered. */
export interface UiScript {
  /** The mode menu's answer: a mode ID, or "" to close it. */
  mode?: string;
  instruction?: string;
  askCancel?: boolean;
  /** Each dialog's button, in order; past the end, the dialog is closed. */
  choices?: number[];
  /** Click Cancel in the progress window after this long. */
  cancelAfterMs?: number;
  /** Press the hotkey again after this long (DSK-04). */
  pressAgainAfterMs?: number;
}

export interface Notice {
  title: string;
  text: string;
}

export interface Dialog extends Notice {
  buttons: string[];
}

/** How a run ended, and what it did to the fake desktop. */
export interface RunResult {
  outcome: string;
  document: string;
  clipboard: Record<string, string>;
  keys: string[];
  pastes: string[];
  writes: { by: 'app' | 'helper'; marked: boolean; formats: string[] }[];
  notices: Notice[];
  dialogs: Dialog[];
  steps: string[];
  /** The mode menus shown, by label. */
  menus: string[][];
  asked: string[];
  settingsOpened: number;
}

export interface TrayStatus {
  state: 'no-browser' | 'ready' | 'update-helper' | 'update-nib';
  browser: string;
  browsers: number;
  maxChars: number;
  modes: string[];
  line: string;
  hotkey: string;
}

interface TrayEvent {
  event: string;
  error?: string;
  [key: string]: unknown;
}

/** What the clipboard holds before each run: rich text you copied earlier. */
export const EARLIER_CLIPBOARD = {
  text: 'what you copied',
  html: '<b>what you copied</b>',
  image: 'PNG',
};

export class FakeTray {
  readonly #process: ChildProcessWithoutNullStreams;
  readonly #events: TrayEvent[] = [];
  readonly #waiters = new Set<() => void>();
  #stderr = '';
  #exited = false;

  private constructor(home: string) {
    this.#process = spawn(FAKE_TRAY, [], {
      env: { ...process.env, NIB_HELPER_HOME: home },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    readline.createInterface({ input: this.#process.stdout }).on('line', (line) => {
      this.#events.push(JSON.parse(line) as TrayEvent);
      this.#wake();
    });
    this.#process.stderr.on('data', (chunk: Buffer) => {
      this.#stderr += chunk.toString();
    });
    this.#process.on('exit', () => {
      this.#exited = true;
      this.#wake();
    });
  }

  /** Starts a tray on the helper folder `home` and waits until its socket listens. */
  static async start(home: string): Promise<FakeTray> {
    const tray = new FakeTray(home);
    await tray.#next('listening', 10_000);
    return tray;
  }

  #wake(): void {
    for (const wake of this.#waiters) wake();
  }

  /** The next event of this kind; an `error` event fails. */
  async #next(kind: string, timeoutMs = 60_000): Promise<TrayEvent> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.#events.findIndex((e) => e.event === kind || e.event === 'error');
      if (index >= 0) {
        const [event] = this.#events.splice(index, 1) as [TrayEvent];
        if (event.event === 'error') throw new Error(`fake tray: ${event.error}`);
        return event;
      }
      if (this.#exited) throw new Error(`fake tray exited before "${kind}": ${this.#stderr}`);
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`fake tray: no "${kind}" within ${timeoutMs} ms`);
      await new Promise<void>((resolve) => {
        const wake = (): void => {
          clearTimeout(timer);
          this.#waiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, left);
        this.#waiters.add(wake);
      });
    }
  }

  #send(command: object): void {
    this.#process.stdin.write(`${JSON.stringify(command)}\n`);
  }

  async #command(command: object, answer = 'ok'): Promise<TrayEvent> {
    this.#send(command);
    return this.#next(answer);
  }

  /** Puts an app in front with this selection; the clipboard holds what you copied earlier. */
  async desktop(script: DesktopScript): Promise<void> {
    await this.#command({ cmd: 'desktop', ...script });
  }

  /** Scripts the helper's windows for the next run. */
  async ui(script: UiScript): Promise<void> {
    await this.#command({ cmd: 'ui', ...script });
  }

  /** Presses the hotkey and waits until the run ends. */
  async hotkey(timeoutMs = 30_000): Promise<RunResult> {
    return (await this.#command({ cmd: 'hotkey', timeoutMs }, 'done')) as unknown as RunResult;
  }

  /** Presses the hotkey and returns at once; `done()` waits for the end. */
  async press(): Promise<void> {
    await this.#command({ cmd: 'hotkey', noWait: true }, 'pressed');
  }

  async done(timeoutMs = 30_000): Promise<RunResult> {
    return (await this.#command({ cmd: 'wait-done', timeoutMs }, 'done')) as unknown as RunResult;
  }

  async status(): Promise<TrayStatus> {
    return (await this.#command({ cmd: 'status' }, 'status')) as unknown as TrayStatus;
  }

  /** Waits until the hub is in this state (a browser with Nib connected: `ready`). */
  async waitFor(state: TrayStatus['state'], timeoutMs = 15_000): Promise<TrayStatus> {
    return (await this.#command(
      { cmd: 'wait-state', state, timeoutMs },
      'status',
    )) as unknown as TrayStatus;
  }

  /** The tray menu's "Open Nib settings". */
  async openSettings(): Promise<Notice[]> {
    return (await this.#command({ cmd: 'open-settings' })).notices as Notice[];
  }

  /** Quits the tray: its socket goes away. */
  async quit(): Promise<void> {
    if (this.#exited) return;
    const exited = new Promise((resolve) => this.#process.once('exit', resolve));
    this.#send({ cmd: 'quit' });
    this.#process.stdin.end();
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))]);
    if (!this.#exited) this.#process.kill();
  }
}

/**
 * Writes the host manifest for this Nib into the test profile, as Set up
 * does: `nib-helper install --manifest-dir`. Chromium on Linux reads it from
 * the profile's own `NativeMessagingHosts` folder.
 */
export function installHost(userDataDir: string, extensionId: string, home: string): void {
  const result = spawnSync(
    NIB_HELPER,
    [
      'install',
      '--manifest-dir',
      path.join(userDataDir, 'NativeMessagingHosts'),
      '--extension-id',
      extensionId,
    ],
    { env: { ...process.env, NIB_HELPER_HOME: home }, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`nib-helper install failed: ${result.stderr || result.stdout}`);
  }
}
