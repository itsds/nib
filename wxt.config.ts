import preact from '@preact/preset-vite';
import { defineConfig } from 'wxt';

/**
 * Nib's add-on ID in Firefox (Phase 6a). It is permanent once AMO signs a
 * version: later versions must keep it, or Firefox treats them as another
 * add-on.
 */
const GECKO_ID = 'nib@itsds';

/**
 * The desktop E2E's own build (Phase 6b, `npm run test:e2e:desktop`): there
 * `nativeMessaging` is required, because Playwright can't accept the
 * browser's permission prompt. It goes to its own folder, so the E2E build
 * and every other build keep the optional permission. `verify:build` fails
 * any production build where it is required.
 */
const DESKTOP_E2E = process.env.NIB_DESKTOP_E2E === '1';

/**
 * Manifest and permissions follow docs/PLAN.md section 3.9, in Chrome and in
 * Firefox. Content scripts are never declared here: they are registered at
 * runtime, only for the sites you enable (Phase 1).
 */
export default defineConfig({
  srcDir: 'src',
  ...(DESKTOP_E2E ? { outDirTemplate: '{{browser}}-mv{{manifestVersion}}-e2e-desktop' } : {}),
  // Explicit imports only: every file says where its APIs come from.
  imports: false,
  manifest: ({ browser }) => ({
    name: 'Nib',
    description:
      'A personal, Grammarly-style writing assistant. Underlines mistakes and rewrites text with Claude.',
    permissions: [
      'storage',
      'scripting',
      'activeTab',
      'contextMenus',
      ...(DESKTOP_E2E ? ['nativeMessaging'] : []),
    ],
    // The desktop helper (Phase 6b): asked for in Options when you turn it on.
    ...(DESKTOP_E2E ? {} : { optional_permissions: ['nativeMessaging'] }),
    host_permissions: ['https://api.anthropic.com/*'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    action: { default_title: 'Nib' },
    commands: {
      'open-panel': {
        suggested_key: { default: 'Ctrl+Shift+Space' },
        description: 'Open or close the rewrite panel',
      },
      'next-issue': {
        suggested_key: { default: 'Alt+Shift+J' },
        description: 'Jump to the next underline',
      },
      'toggle-site': {
        description: 'Turn live checking on or off for this site',
      },
    },
    ...(browser === 'firefox' ? firefoxOnly : {}),
  }),
  zip: {
    // The sources AMO reviews next to a signed build (Phase 6a, task 6a.10):
    // what `npm ci && npm run build:firefox` needs, nothing generated.
    // Every file but dotfiles, then two dotfiles: the Node version and npm's settings.
    includeSources: ['**/*', '.nvmrc', '.npmrc'],
    excludeSources: [
      '.output/**',
      '.wxt/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'playwright-report-firefox/**',
      'test-results-firefox/**',
      'playwright-report-desktop/**',
      'test-results-desktop/**',
      // Nib Helper's builds (Phase 6b); its sources stay in.
      'helper/dist/**',
      'web-ext-artifacts/**',
      'docs/errors/**',
      '.env*',
    ],
  },
  vite: () => ({
    plugins: [preact()],
  }),
});

/**
 * Firefox's own manifest fields (docs/PLAN.md, Phase 6a). WXT already turns
 * the background into an event page (`background.scripts`), which is all
 * Firefox runs.
 */
const firefoxOnly = {
  browser_specific_settings: {
    gecko: {
      id: GECKO_ID,
      // The first release where Firefox, on the desktop and on Android, knows
      // the data-collection consent key below (desktop has it from 140, and
      // `web-ext lint` checks Android's 142 too). Every API Nib uses is there
      // (FFX-06: openPopup without a gesture needs 149).
      strict_min_version: '142.0',
      // Nib sends the text you write in web pages, mail and chat included, to
      // Anthropic or to your LanguageTool server. Firefox shows this at
      // install (FFX-10).
      data_collection_permissions: {
        required: ['websiteContent', 'personalCommunications'],
      },
    },
  },
  // FFX-09: Firefox's default MV3 policy adds upgrade-insecure-requests, which
  // would send your LanguageTool server on http://localhost over https.
  // Scripts stay Nib's own only (PLAN 3.10, rule 9).
  content_security_policy: { extension_pages: "script-src 'self'" },
};
