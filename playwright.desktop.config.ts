import { defineConfig } from '@playwright/test';

// The desktop E2E (Phase 6b, task 6b.12): the extension's desktop E2E build
// (MockEngine, `nativeMessaging` required), the real bridge installed into
// the test profile, and a scripted tray in place of the system. Built by
// `npm run test:e2e:desktop` (scripts/build-desktop-e2e.mjs). Tests never call
// the real API. It runs on Linux (the CI job `desktop-e2e`): Chromium reads
// the host manifest from the profile's own folder there.
export default defineConfig({
  testDir: 'tests/e2e-desktop',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  ...(process.env.CI ? { workers: 2 } : {}),
  outputDir: 'test-results-desktop',
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-desktop' }]]
    : 'list',
  use: {
    trace: 'off',
  },
});
