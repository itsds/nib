// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Security rules from docs/PLAN.md section 3.10. They apply to every file.
 * `no-restricted-syntax` can only be set once per file, so content-script
 * files below re-use this list and add to it.
 */
const bannedSyntax = [
  {
    selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
    message: 'Banned (PLAN 3.10): build DOM with textContent or Preact text nodes.',
  },
  {
    selector:
      'MemberExpression[computed=true][property.value=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
    message: 'Banned (PLAN 3.10): build DOM with textContent or Preact text nodes.',
  },
  {
    selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
    message: 'Banned (PLAN 3.10): model output is rendered as text only.',
  },
  {
    selector:
      'CallExpression[arguments.0.value="message"][callee.property.name="addEventListener"]',
    message: 'Banned (PLAN 3.5): Nib never listens to window.postMessage.',
  },
  {
    selector: 'CallExpression[arguments.0.value="message"][callee.name="addEventListener"]',
    message: 'Banned (PLAN 3.5): Nib never listens to window.postMessage.',
  },
  {
    selector: 'AssignmentExpression[left.property.name="onmessage"]',
    message: 'Banned (PLAN 3.5): Nib never listens to window.postMessage.',
  },
  {
    selector: 'MemberExpression[property.name=/^(onMessageExternal|onConnectExternal)$/]',
    message: 'Banned (PLAN 3.10): Nib accepts messages only from its own contexts.',
  },
];

/**
 * PLAN 3.10 rule 14 (Phase 6b, DSK-41): only the background holds the desktop
 * helper's native port. Extension pages, content scripts and shared code never
 * call it (`verify:build` checks the built bundles too).
 */
const nativeMessaging = {
  selector: 'MemberExpression[property.name=/^(connectNative|sendNativeMessage)$/]',
  message: 'Banned (PLAN 3.10 rule 14): only the background talks to Nib Helper.',
};

/**
 * PLAN 3.10 rule 13 (Phase 6d): Nib never reads the clipboard. Text comes in
 * only through a paste you make into Nib's own box. Source files only: the
 * tests read the clipboard to see what Nib copied.
 */
const clipboardReads = [
  {
    selector: 'MemberExpression[property.name="readText"]',
    message: 'Banned (PLAN 3.10 rule 13): Nib never reads the clipboard. You paste into its box.',
  },
  {
    selector: 'MemberExpression[object.property.name="clipboard"][property.name="read"]',
    message: 'Banned (PLAN 3.10 rule 13): Nib never reads the clipboard. You paste into its box.',
  },
  {
    selector: 'CallExpression[callee.property.name="execCommand"][arguments.0.value="paste"]',
    message: 'Banned (PLAN 3.10 rule 13): Nib never reads the clipboard. You paste into its box.',
  },
];

const bannedProperties = [
  { object: 'document', property: 'write', message: 'Banned (PLAN 3.10).' },
  { object: 'document', property: 'writeln', message: 'Banned (PLAN 3.10).' },
];

const sdkImport = {
  name: '@anthropic-ai/sdk',
  message: 'The Claude SDK is used only in src/engine/claude.ts and src/engine/errors.ts.',
};
const zodImport = {
  name: 'zod',
  message: "Import z from src/shared/zod.ts: it turns zod's eval probe off (FFX-14).",
};
const secretsImport = {
  group: ['**/background/secrets', '**/background/secrets.ts'],
  message: 'The API key stays in the background (PLAN 3.10 rule 1).',
};

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      '.output/',
      '.wxt/',
      'coverage/',
      'playwright-report/',
      'test-results/',
      'playwright-report-firefox/',
      'test-results-firefox/',
      'playwright-report-desktop/',
      'test-results-desktop/',
      'web-ext-artifacts/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.browser },
    },
    rules: {
      'no-restricted-syntax': ['error', ...bannedSyntax, ...clipboardReads, nativeMessaging],
      'no-restricted-properties': ['error', ...bannedProperties],
      'no-restricted-imports': [
        'error',
        { paths: [sdkImport, zodImport], patterns: [secretsImport] },
      ],
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.tsx'],
    ...reactHooks.configs.flat['recommended-latest'],
  },
  {
    // Source code logs only through src/shared/log.ts (metadata only, PLAN 3.10 rule 6).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/shared/log.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    // The engine may use the SDK, but never reads the stored key itself.
    files: ['src/engine/claude.ts', 'src/engine/errors.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [zodImport], patterns: [secretsImport] }],
    },
  },
  {
    // The background owns the key, and the desktop helper's port (DSK-41).
    files: ['src/background/**/*.ts', 'src/entrypoints/background.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [sdkImport, zodImport] }],
      'no-restricted-syntax': ['error', ...bannedSyntax, ...clipboardReads],
    },
  },
  {
    // Content scripts make no network requests and never touch the engine or the key.
    files: ['src/content/**/*.{ts,tsx}', 'src/entrypoints/content/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
          name,
          message: 'Content scripts make no network requests (PLAN 3.10 rule 2).',
        })),
      ],
      'no-restricted-properties': [
        'error',
        ...bannedProperties,
        { object: 'navigator', property: 'sendBeacon', message: 'No network in content scripts.' },
        { object: 'window', property: 'fetch', message: 'No network in content scripts.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [sdkImport, zodImport],
          patterns: [
            secretsImport,
            {
              group: ['**/engine/*', '**/background/*'],
              message: 'Content scripts talk to the background only through messages.',
            },
          ],
        },
      ],
    },
  },
  {
    // Phase 6d, CLP-02: on a canvas editor (Google Docs) Nib reads nothing and
    // edits nothing. The clipboard panel can't import the code that finds
    // fields, reads text or selections, checks as you type or edits a page.
    files: ['src/content/clipboard-panel.ts', 'src/content/canvas.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [sdkImport, zodImport],
          patterns: [
            secretsImport,
            {
              group: ['**/engine/*', '**/background/*'],
              message: 'Content scripts talk to the background only through messages.',
            },
            {
              group: [
                '**/fields/*',
                '**/adapters/*',
                '**/textmodel/*',
                '**/live/*',
                '**/debug/*',
                '**/scope',
                '**/text',
                '**/apply',
                '**/apply-session',
                '**/cards',
                '**/scheduler',
                '**/main',
              ],
              message: 'On canvas editors Nib reads nothing and edits nothing (CLP-02).',
            },
          ],
        },
      ],
    },
  },
  {
    // The one place that imports zod itself (FFX-14).
    files: ['src/shared/zod.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [sdkImport], patterns: [secretsImport] }],
    },
  },
  {
    // Tests and tooling may import anything and run in Node.
    files: ['tests/**/*.{ts,tsx}', '*.config.ts', 'scripts/**/*.{ts,js,mjs}'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-restricted-imports': 'off',
      // Tests read the clipboard to see what Nib copied (rule 13 is for Nib's code).
      'no-restricted-syntax': ['error', ...bannedSyntax],
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
);
