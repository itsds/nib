import type { BrowserContext, CDPSession, Page, Worker } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Measuring for the soak and stress tests (docs/PLAN.md tasks 5.2 and 5.3).
 * A page's heap is read after two forced garbage collections, through the
 * Chrome DevTools Protocol. Nib's content script lives in the page's renderer
 * (its isolated world shares the page's V8 heap), so a leak in Nib shows here.
 */

export interface PageSample {
  /** Bytes of JS heap in use after garbage collection. */
  heap: number;
  /** DOM nodes and JS event listeners alive in the renderer. */
  nodes: number;
  listeners: number;
}

export interface Probe {
  sample(): Promise<PageSample>;
  /** A heap snapshot, for DevTools' Memory panel: to find what grew when a soak fails. */
  snapshot(file: string): Promise<void>;
}

export async function probe(context: BrowserContext, page: Page): Promise<Probe> {
  const cdp: CDPSession = await context.newCDPSession(page);
  return {
    async sample() {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.collectGarbage');
      const { usedSize } = await cdp.send('Runtime.getHeapUsage');
      const counters = await cdp.send('Memory.getDOMCounters');
      return { heap: usedSize, nodes: counters.nodes, listeners: counters.jsEventListeners };
    },
    async snapshot(file) {
      const chunks: string[] = [];
      const onChunk = ({ chunk }: { chunk: string }) => chunks.push(chunk);
      cdp.on('HeapProfiler.addHeapSnapshotChunk', onChunk);
      try {
        await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
      } finally {
        cdp.off('HeapProfiler.addHeapSnapshotChunk', onChunk);
      }
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, chunks.join(''));
    },
  };
}

export interface WorkerSample {
  /** Bytes of the service worker's JS heap after garbage collection. */
  heap: number;
  /** Bytes the background keeps in chrome.storage.local and .session. */
  local: number;
  session: number;
}

/**
 * The service worker's heap and what it keeps in storage: both must stay
 * bounded (caches, the diagnostics buffer, usage, dismissals). Playwright has
 * no CDP session for a worker, so the page's session attaches to the worker's
 * target and passes messages to it; a fresh attach each time, in case Chrome
 * restarted the worker.
 */
export async function workerSample(
  context: BrowserContext,
  page: Page,
  serviceWorker: Worker,
): Promise<WorkerSample> {
  const storage = await serviceWorker.evaluate(async () => ({
    local: await chrome.storage.local.getBytesInUse(null),
    session: await chrome.storage.session.getBytesInUse(null),
  }));
  const cdp = await context.newCDPSession(page);
  try {
    const { targetInfos } = await cdp.send('Target.getTargets');
    const target = targetInfos.find(
      (t) => t.type === 'service_worker' && t.url === serviceWorker.url(),
    );
    if (!target) throw new Error('no service worker target');
    const { sessionId } = await cdp.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: false,
    });
    const waiting = new Map<number, (result: unknown) => void>();
    cdp.on('Target.receivedMessageFromTarget', (event) => {
      if (event.sessionId !== sessionId) return;
      const message = JSON.parse(event.message) as { id?: number; result?: unknown };
      if (message.id !== undefined) waiting.get(message.id)?.(message.result);
    });
    let id = 0;
    const call = (method: string) =>
      new Promise<unknown>((resolve) => {
        id += 1;
        waiting.set(id, resolve);
        void cdp.send('Target.sendMessageToTarget', {
          sessionId,
          message: JSON.stringify({ id, method, params: {} }),
        });
      });
    await call('HeapProfiler.collectGarbage');
    await call('HeapProfiler.collectGarbage');
    const usage = (await call('Runtime.getHeapUsage')) as { usedSize: number };
    await cdp.send('Target.detachFromTarget', { sessionId });
    return { heap: usage.usedSize, ...storage };
  } finally {
    await cdp.detach();
  }
}

export const MB = 1024 * 1024;

export function mb(bytes: number): string {
  return `${(bytes / MB).toFixed(2)} MB`;
}

export function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/** Where the long tests write their reports (`LONG_REPORT_DIR`, default tests/long/reports). */
export const REPORT_DIR = path.resolve(
  import.meta.dirname,
  process.env.LONG_REPORT_DIR ?? 'reports',
);

/**
 * Write a markdown report, named by `date` (UTC; default now); returns its path.
 * A run that writes its report again and again passes its start, so it keeps
 * one file even when it goes past midnight.
 */
export async function writeReport(
  name: string,
  lines: string[],
  date: Date = new Date(),
): Promise<string> {
  await mkdir(REPORT_DIR, { recursive: true });
  const file = path.join(REPORT_DIR, `${date.toISOString().slice(0, 10)}-${name}.md`);
  await writeFile(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

/** A markdown table. */
export function table(head: string[], rows: (string | number)[][]): string[] {
  return [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}

export function p95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

/** Start counting long tasks (over 50 ms) in the page. */
export async function watchLongTasks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: number[] = [];
    Object.assign(window, { nibLongTasks: seen });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.push(entry.duration);
    }).observe({ type: 'longtask' });
  });
}

/** The long tasks seen so far, in milliseconds; `reset` starts over. */
export function longTasks(page: Page, reset = false): Promise<number[]> {
  return page.evaluate((clear) => {
    const seen = (window as unknown as { nibLongTasks?: number[] }).nibLongTasks ?? [];
    const out = [...seen];
    if (clear) seen.length = 0;
    return out;
  }, reset);
}
