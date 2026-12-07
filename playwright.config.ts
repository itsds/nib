import { defineConfig } from '@playwright/test';

// The E2E suite loads the real extension, built with the mock engine
// (`npm run build:e2e` -> .output/chrome-mv3-e2e). Tests never call the real API.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  ...(process.env.CI ? { workers: 2 } : {}),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'off',
  },
});
