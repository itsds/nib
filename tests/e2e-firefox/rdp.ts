import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * A small client for Firefox's Remote Debugging Protocol (the one
 * about:debugging and `web-ext run` use), for the Firefox E2E (docs/PLAN.md
 * task 6a.9). Playwright's Firefox can't load an extension, so the tests
 * start Firefox with `--start-debugger-server <port>` and use this to:
 * install the E2E build as a temporary add-on, evaluate code in Nib's
 * background (its test hooks), stop the event page (FFX-02), and change
 * Nib's site access as about:addons does (FFX-04).
 *
 * Packets are `<byte length>:<JSON>`. Requests go `to` an actor; its
 * replies come back `from` it, in order. Packets with a `type` in EVENTS
 * are notifications, not replies.
 */

export type Packet = Record<string, unknown> & { from?: string };

const EVENTS = new Set([
  'evaluationResult',
  'tabNavigated',
  'tabListChanged',
  'addonListChanged',
  'workerListChanged',
  'serviceWorkerRegistrationListChanged',
  'processListChanged',
  'frameUpdate',
  'newSource',
  'consoleAPICall',
  'pageError',
  'logMessage',
  'descriptor-destroyed',
  'target-available-form',
  'target-destroyed-form',
  'resource-available-form',
  'resources-available-array',
  'resources-updated-array',
  'resources-destroyed-array',
  'forwardingCancelled',
  'networkEvent',
  'networkEventUpdate',
]);

export class RdpError extends Error {
  constructor(
    readonly actor: string,
    readonly code: string,
    message: string,
  ) {
    super(`${actor}: ${code}: ${message}`);
  }
}

export interface EventQueue {
  /** The first collected event matching `match`, now or when it comes. */
  take(match: (packet: Packet) => boolean, timeoutMs?: number): Promise<Packet>;
  stop(): void;
}

interface Pending {
  resolve(packet: Packet): void;
  reject(error: Error): void;
}

export class RdpClient {
  private buffer = Buffer.alloc(0);
  private readonly pending = new Map<string, Pending[]>();
  private readonly listeners = new Set<(packet: Packet) => void>();
  private closed: Error | null = null;

  private constructor(private readonly socket: net.Socket) {
    socket.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    const fail = (error: Error) => {
      this.closed = error;
      for (const queue of this.pending.values()) for (const p of queue) p.reject(error);
      this.pending.clear();
    };
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('RDP connection closed')));
  }

  /** Connect, retrying while Firefox starts its debugger server. */
  static async connect(port: number, timeoutMs = 30_000): Promise<RdpClient> {
    const deadline = Date.now() + timeoutMs;
    let last: unknown;
    while (Date.now() < deadline) {
      try {
        const socket = await new Promise<net.Socket>((resolve, reject) => {
          const s = net.connect({ host: '127.0.0.1', port }, () => resolve(s));
          s.once('error', reject);
        });
        const client = new RdpClient(socket);
        // The root actor greets first: {from: 'root', applicationType: 'browser', …}.
        await client.expectReply('root', 10_000);
        return client;
      } catch (error) {
        last = error;
        await sleep(250);
      }
    }
    throw new Error(`Firefox's debugger server never answered on ${port}: ${String(last)}`);
  }

  private drain(): void {
    for (;;) {
      const colon = this.buffer.indexOf(':'.charCodeAt(0));
      if (colon < 0) return;
      const header = this.buffer.subarray(0, colon).toString('ascii');
      if (!/^\d+$/.test(header)) {
        // Bulk packets ("bulk <actor> <type> <length>:") are never asked for here.
        throw new Error(`unexpected RDP packet header: ${header.slice(0, 40)}`);
      }
      const length = Number(header);
      if (this.buffer.length < colon + 1 + length) return;
      const body = this.buffer.subarray(colon + 1, colon + 1 + length).toString('utf8');
      this.buffer = this.buffer.subarray(colon + 1 + length);
      this.dispatch(JSON.parse(body) as Packet);
    }
  }

  private dispatch(packet: Packet): void {
    const from = packet.from ?? '';
    const type = typeof packet.type === 'string' ? packet.type : null;
    if (type === null || !EVENTS.has(type)) {
      const queue = this.pending.get(from);
      const next = queue?.shift();
      if (next) {
        if (typeof packet.error === 'string') {
          const text = typeof packet.message === 'string' ? packet.message : '';
          next.reject(new RdpError(from, packet.error, text));
        } else {
          next.resolve(packet);
        }
        return;
      }
    }
    for (const listener of this.listeners) listener(packet);
  }

  private expectReply(actor: string, timeoutMs: number): Promise<Packet> {
    if (this.closed) return Promise.reject(this.closed);
    return new Promise<Packet>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no reply from ${actor} in ${timeoutMs} ms`)),
        timeoutMs,
      );
      const queue = this.pending.get(actor) ?? [];
      queue.push({
        resolve: (p) => {
          clearTimeout(timer);
          resolve(p);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.pending.set(actor, queue);
    });
  }

  /** Send `type` to `actor` and wait for its reply. */
  request(
    actor: string,
    type: string,
    params: Record<string, unknown> = {},
    timeoutMs = 30_000,
  ): Promise<Packet> {
    const reply = this.expectReply(actor, timeoutMs);
    const json = JSON.stringify({ to: actor, type, ...params });
    this.socket.write(`${Buffer.byteLength(json, 'utf8')}:${json}`);
    return reply;
  }

  /** Call `listener` for every event from now on. Returns what stops it. */
  onEvent(listener: (packet: Packet) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Collect the events that pass `filter`, starting now. Call it before the
   * request that causes them: Firefox often sends a reply and its event in
   * one chunk, and an event that arrives before anyone listens is dropped.
   */
  collect(filter: (packet: Packet) => boolean): EventQueue {
    const seen: Packet[] = [];
    const waiting: { match: (packet: Packet) => boolean; resolve: (packet: Packet) => void }[] = [];
    const listener = (packet: Packet) => {
      if (!filter(packet)) return;
      const index = waiting.findIndex((w) => w.match(packet));
      if (index < 0) seen.push(packet);
      else waiting.splice(index, 1)[0]?.resolve(packet);
    };
    this.listeners.add(listener);
    return {
      take: (match, timeoutMs = 30_000) =>
        new Promise<Packet>((resolve, reject) => {
          const index = seen.findIndex(match);
          if (index >= 0) {
            resolve(seen.splice(index, 1)[0] as Packet);
            return;
          }
          const entry = {
            match,
            resolve: (packet: Packet) => {
              clearTimeout(timer);
              resolve(packet);
            },
          };
          const timer = setTimeout(() => {
            waiting.splice(waiting.indexOf(entry), 1);
            reject(new Error(`no matching RDP event in ${timeoutMs} ms`));
          }, timeoutMs);
          waiting.push(entry);
        }),
      stop: () => {
        this.listeners.delete(listener);
      },
    };
  }

  close(): void {
    this.socket.destroy();
  }
}

/** A JS value from a grip: primitives, and long strings read whole. */
async function gripValue(client: RdpClient, grip: unknown): Promise<unknown> {
  if (grip === null || typeof grip !== 'object') return grip;
  const g = grip as { type?: string; actor?: string; length?: number; class?: string };
  if (g.type === 'undefined') return undefined;
  if (g.type === 'null') return null;
  if (g.type === 'longString' && g.actor && typeof g.length === 'number') {
    const reply = await client.request(g.actor, 'substring', { start: 0, end: g.length });
    return reply.substring;
  }
  return { grip: g.type ?? 'object', class: g.class };
}

/**
 * Where to evaluate: a console actor (its target's global), or a window of
 * that target's process by its inner window ID, as the console's frame
 * picker does.
 */
export type EvalTarget = string | { console: string; innerWindowID?: number };

/**
 * Evaluate `text` in `target` and return its value. The code must produce a
 * JSON-compatible primitive (a string, as the helpers below arrange).
 * Exceptions become errors.
 */
export async function evaluate(client: RdpClient, target: EvalTarget, text: string) {
  const consoleActor = typeof target === 'string' ? target : target.console;
  const windowId = typeof target === 'string' ? undefined : target.innerWindowID;
  const results = client.collect((p) => p.from === consoleActor && p.type === 'evaluationResult');
  let result: Packet;
  try {
    const started = await client.request(consoleActor, 'evaluateJSAsync', {
      text,
      eager: false,
      ...(windowId === undefined ? {} : { innerWindowID: windowId }),
    });
    const resultID = started.resultID;
    result = await results
      .take((p) => p.resultID === resultID)
      .catch((error: unknown) => {
        throw new Error(
          `${String(error)} (evaluating in ${consoleActor}: ${text.slice(0, 80).replace(/\s+/g, ' ')}…)`,
        );
      });
  } finally {
    results.stop();
  }
  if (result.exception !== undefined && result.exception !== null) {
    const message =
      typeof result.exceptionMessage === 'string'
        ? result.exceptionMessage
        : JSON.stringify(await gripValue(client, result.exception));
    throw new Error(`evaluation failed: ${message}`);
  }
  return gripValue(client, result.result);
}

let calls = 0;

/**
 * Run `body` (the source of an async function) with `args` in a console
 * actor's global and return what it resolves to. Works whether or not the
 * server awaits promises: the outcome is parked on the global and read back.
 */
export async function run<T>(
  client: RdpClient,
  consoleActor: EvalTarget,
  body: string,
  args: unknown[],
  timeoutMs = 30_000,
): Promise<T> {
  calls += 1;
  const slot = `__nibE2E_${process.pid}_${calls}`;
  await evaluate(
    client,
    consoleActor,
    `void (async () => {
      const outcome = { done: false };
      globalThis[${JSON.stringify(slot)}] = outcome;
      try {
        const value = await (${body})(...${JSON.stringify(args)});
        outcome.value = JSON.stringify(value === undefined ? null : value);
      } catch (error) {
        outcome.error = String(error && error.stack ? error.message + '\\n' + error.stack : error);
      }
      outcome.done = true;
    })();`,
  );
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const read = await evaluate(
      client,
      consoleActor,
      `(() => {
        const o = globalThis[${JSON.stringify(slot)}];
        if (!o || !o.done) return '';
        delete globalThis[${JSON.stringify(slot)}];
        return JSON.stringify(o);
      })()`,
    );
    if (typeof read === 'string' && read !== '') {
      const outcome = JSON.parse(read) as { value?: string; error?: string };
      if (outcome.error !== undefined) throw new Error(outcome.error);
      return JSON.parse(outcome.value ?? 'null') as T;
    }
    if (Date.now() > deadline) throw new Error(`no result in ${timeoutMs} ms`);
    await sleep(25);
  }
}
