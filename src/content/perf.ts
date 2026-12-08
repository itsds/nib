/**
 * Timing of Nib's own handlers for the performance tests (docs/TESTING.md
 * section 4): E2E builds only. Elsewhere `timed` hands back the handler
 * itself, and the bundler drops the rest.
 */

const ON = import.meta.env.MODE === 'e2e';
const samples = new Map<string, number[]>();

/** `fn`, timed under `name` in E2E builds. */
export function timed<A extends unknown[]>(
  name: string,
  fn: (...args: A) => void,
): (...args: A) => void {
  if (!ON) return fn;
  return (...args: A) => {
    const start = performance.now();
    try {
      fn(...args);
    } finally {
      let list = samples.get(name);
      if (!list) samples.set(name, (list = []));
      list.push(performance.now() - start);
    }
  };
}

/** Milliseconds per call, by handler name. */
export function perfSamples(): Record<string, number[]> {
  return Object.fromEntries(samples);
}

export function resetPerf(): void {
  samples.clear();
}
