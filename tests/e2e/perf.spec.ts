import type { MockScenarioInput } from '../../src/engine/mock';
import { expect, test } from './fixtures';
import { openSite, serveFixtures, topHook } from './sites';

/**
 * Performance and memory budgets (docs/TESTING.md section 4) with live
 * checking on: Nib's input handler, timed in E2E builds, stays under 2 ms at
 * the 95th percentile while you type at 60 words a minute, no long task
 * passes 50 ms, and 50 fields opened and closed leave no observers behind
 * and less than 5 MB of heap.
 */

const HAS: NonNullable<NonNullable<MockScenarioInput['check']>['issues']>[number] = {
  original: 'has',
  replacements: ['have'],
  context_before: 'i',
  context_after: 'a apple',
  category: 'grammar',
  explanation: 'Use "have" with "I".',
  confidence: 'high',
};

test.beforeEach(async ({ context }) => {
  await serveFixtures(context);
});

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

test('typing at 60 wpm for 300 characters: input handler p95 under 2 ms, no long task over 50 ms', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(120_000);
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await setScenario({ check: { issues: [HAS] } });
  await page.evaluate(() => {
    const seen: number[] = [];
    Object.assign(window, { longTasks: seen });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.push(entry.duration);
    }).observe({ type: 'longtask' });
  });
  const field = page.locator('#ta');
  await field.click();
  await page.keyboard.press('Control+End');
  // Live issues are on the field before the typing starts.
  await expect
    .poll(
      async () =>
        (await topHook<{ drawn: unknown[] }>(serviceWorker, page, 'underlines')).drawn.length,
    )
    .toBe(1);
  await topHook(serviceWorker, page, 'perf', true);
  const sentence = ' We type a few calm words while Nib watches the field.';
  const text = sentence.repeat(6).slice(0, 300);
  // 60 words a minute is 5 characters a second.
  await page.keyboard.type(text, { delay: 200 });
  // The pause after typing: a check, its answer and a redraw.
  await page.waitForTimeout(2_000);
  const perf = await topHook<Record<string, number[]>>(serviceWorker, page, 'perf');
  const input = perf.input ?? [];
  const change = perf.change ?? [];
  expect(input.length).toBeGreaterThanOrEqual(300);
  expect(p95(input)).toBeLessThan(2);
  expect(p95(change)).toBeLessThan(2);
  const longTasks = await page.evaluate(
    () => (window as unknown as { longTasks: number[] }).longTasks,
  );
  expect(longTasks.filter((ms) => ms > 50)).toEqual([]);
  await expect(field).toHaveValue(/watches the field/);
});

test('memory: 50 fields opened and closed leave no observers and under 5 MB of heap', async ({
  context,
  extensionId,
  serviceWorker,
  setScenario,
}) => {
  test.setTimeout(120_000);
  const page = await openSite({ context, extensionId, serviceWorker, setScenario }, 'textarea', []);
  await setScenario({ check: { issues: [HAS] } });
  const cdp = await context.newCDPSession(page);
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  };
  const counters = () =>
    topHook<{ live: number; watching: number; adapters: number; overlay: number }>(
      serviceWorker,
      page,
      'counters',
    );
  const cycle = async (n: number) => {
    await page.evaluate((i) => {
      const area = document.createElement('textarea');
      area.id = `tmp${i}`;
      area.value = 'i has a apple for lunch today.';
      document.body.append(area);
    }, n);
    await page.locator(`#tmp${n}`).click();
    await page.keyboard.type(' ok');
    await page.locator(`#tmp${n}`).evaluate((el) => el.remove());
  };
  // Warm up: code paths compiled, the layer made.
  for (let i = 0; i < 3; i += 1) await cycle(i);
  await expect.poll(counters).toEqual({ live: 0, watching: 0, adapters: 0, overlay: 0 });
  const before = await heap();
  for (let i = 3; i < 53; i += 1) await cycle(i);
  await expect.poll(counters).toEqual({ live: 0, watching: 0, adapters: 0, overlay: 0 });
  const growth = (await heap()) - before;
  expect(growth).toBeLessThan(5 * 1024 * 1024);
});
