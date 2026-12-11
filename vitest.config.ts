import { WxtVitest } from 'wxt/testing/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    include: ['tests/unit/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['tests/helpers/setup.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      // Entrypoints and UI are covered by the Playwright E2E suite (TESTING.md section 1).
      // Modules that only make sense in a real browser (layout, focus, editors,
      // Ports) are covered by the E2E suite instead (TESTING.md principle 2).
      exclude: [
        'src/entrypoints/**',
        'src/**/*.tsx',
        'src/content/main.ts',
        'src/content/clipboard-panel.ts',
        'src/content/layer.ts',
        'src/content/textmodel/mirror.ts',
        'src/content/test-hook.ts',
        'src/content/perf.ts',
        'src/content/live/overlay.ts',
        'src/content/clipboard.ts',
        'src/content/ui/useRewrite.ts',
        'src/shared/rewrite-client.ts',
      ],
      reporter: ['text-summary', 'html'],
      thresholds: {
        lines: 90,
        branches: 85,
        functions: 90,
        statements: 90,
        // PLAN Phase 2 exit criterion: src/core has at least 90% line and branch coverage.
        'src/core/**': { lines: 90, branches: 90 },
      },
    },
  },
});
