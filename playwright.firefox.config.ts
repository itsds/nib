import { defineConfig } from '@playwright/test';

// The Firefox E2E (docs/PLAN.md task 6a.9): Playwright's Firefox with the
// Firefox E2E build (`npm run build:firefox:e2e` -> .output/firefox-mv3-e2e)
// installed as a temporary add-on over Firefox's debugger. MockEngine and the
// fake LanguageTool server answer; tests never call the real API.
export default defineConfig({
  testDir: 'tests/e2e-firefox',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  ...(process.env.CI ? { workers: 2 } : {}),
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-firefox' }]]
    : 'list',
  outputDir: 'test-results-firefox',
  use: {
    trace: 'off',
  },
});
