import path from 'node:path';
import { defineConfig } from 'vite';

// Builds the fixture pages into .output/fixtures. E2E tests serve them at
// https://<name>.nib.test/ through Playwright routing (tests/e2e/serve.ts).
const root = import.meta.dirname;
const pages = [
  'textarea',
  'react-textarea',
  'contenteditable',
  'prosemirror',
  'lexical',
  'quill',
  'draft',
  'slate',
  'ckeditor5',
  'gmail-like',
  'tinymce-iframe',
  'shadow-dom',
  'frames',
  'frame-editor',
  'strict-csp',
  'lab',
  'layout-torture',
  'chat',
  'canvas-editor',
  'compose',
];

export default defineConfig({
  root,
  base: './',
  logLevel: 'warn',
  // Draft.js (through fbjs) still refers to Node's `global`.
  define: { global: 'globalThis' },
  build: {
    outDir: path.resolve(root, '../../.output/fixtures'),
    emptyOutDir: true,
    target: 'esnext',
    minify: false,
    rolldownOptions: {
      input: Object.fromEntries(pages.map((p) => [p, path.resolve(root, `${p}.html`)])),
    },
  },
});
