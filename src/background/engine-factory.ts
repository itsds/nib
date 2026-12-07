import { ClaudeEngine } from '../engine/claude';
import type { Engine } from '../engine/engine';
import { MockEngine, storageScenario } from '../engine/mock';

/**
 * The real engine in every build except the E2E build (`wxt build --mode e2e`).
 * `import.meta.env.MODE` is replaced at build time, so the mock is removed
 * from production builds (scripts/verify-build.mjs checks this).
 */
export function createEngine(): Engine {
  if (import.meta.env.MODE === 'e2e') return new MockEngine(storageScenario());
  return new ClaudeEngine();
}
