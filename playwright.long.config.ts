import { defineConfig } from '@playwright/test';

// The long tests (docs/PLAN.md tasks 5.2 and 5.3): the soak and stress tests
// run on the fixtures with the E2E build (MockEngine, no API calls), one at a
// time, apart from `npm run test:e2e`. Run them with `npm run test:soak` and
// `npm run test:stress`; each writes a report to tests/long/reports/.
export default defineConfig({
  testDir: 'tests/long',
  timeout: 30 * 60_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    trace: 'off',
  },
});
