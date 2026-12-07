import preact from '@preact/preset-vite';
import { defineConfig } from 'wxt';

// Manifest and permissions follow docs/PLAN.md section 3.9.
// Content scripts are never declared here: they are registered at runtime,
// only for the sites you enable (Phase 1).
export default defineConfig({
  srcDir: 'src',
  // Explicit imports only: every file says where its APIs come from.
  imports: false,
  manifest: {
    name: 'Nib',
    description:
      'A personal, Grammarly-style writing assistant. Underlines mistakes and rewrites text with Claude.',
    permissions: ['storage', 'scripting', 'activeTab', 'contextMenus'],
    host_permissions: ['https://api.anthropic.com/*'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    action: { default_title: 'Nib' },
    commands: {
      'open-panel': {
        suggested_key: { default: 'Ctrl+Shift+Space' },
        description: 'Open or close the rewrite panel',
      },
      'next-issue': {
        suggested_key: { default: 'Alt+Shift+N' },
        description: 'Jump to the next underline',
      },
      'toggle-site': {
        description: 'Turn live checking on or off for this site',
      },
    },
  },
  vite: () => ({
    plugins: [preact()],
  }),
});
