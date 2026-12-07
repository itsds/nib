import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

/**
 * The security rules in docs/PLAN.md section 3.10 are enforced by ESLint.
 * These tests lint small snippets as if they lived at given paths, so a rule
 * that is removed or weakened by accident fails here.
 */
const eslint = new ESLint({
  cwd: process.cwd(),
  // Snippets are virtual files: switch type-aware parsing off, keep every other rule.
  overrideConfig: [tseslint.configs.disableTypeChecked],
});

async function rulesFor(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path });
  return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`);
}

describe('PLAN 3.10 lint rules', () => {
  it.each([
    ['innerHTML', 'export function f(el: HTMLElement) { el.innerHTML = "x"; }'],
    ['outerHTML', 'export function f(el: HTMLElement) { return el.outerHTML; }'],
    [
      'insertAdjacentHTML',
      'export function f(el: HTMLElement) { el.insertAdjacentHTML("beforeend", "x"); }',
    ],
    ['computed innerHTML', 'export function f(el: HTMLElement) { el["innerHTML"] = "x"; }'],
    ['window message listener', 'window.addEventListener("message", () => undefined);'],
    ['bare message listener', 'addEventListener("message", () => undefined);'],
    ['onmessage', 'window.onmessage = () => undefined;'],
    ['onMessageExternal', 'chrome.runtime.onMessageExternal.addListener(() => undefined);'],
    ['onConnectExternal', 'chrome.runtime.onConnectExternal.addListener(() => undefined);'],
  ])('bans %s everywhere in src', async (_name, code) => {
    expect(await rulesFor('src/shared/snippet.ts', code)).toContain('no-restricted-syntax');
  });

  it('bans document.write and document.writeln', async () => {
    expect(await rulesFor('src/shared/snippet.ts', 'document.write("x");')).toContain(
      'no-restricted-properties',
    );
    expect(await rulesFor('src/shared/snippet.ts', 'document.writeln("x");')).toContain(
      'no-restricted-properties',
    );
  });

  it('bans dangerouslySetInnerHTML in components', async () => {
    const code = 'export const A = () => <div dangerouslySetInnerHTML={{ __html: "x" }} />;';
    expect(await rulesFor('src/entrypoints/options/Snippet.tsx', code)).toContain(
      'no-restricted-syntax',
    );
  });

  it('bans eval and new Function', async () => {
    expect(await rulesFor('src/shared/snippet.ts', 'eval("1");')).toContain('no-eval');
    expect(
      await rulesFor('src/shared/snippet.ts', 'export const f = new Function("x");'),
    ).toContain('no-new-func');
  });

  it('allows textContent', async () => {
    expect(
      await rulesFor(
        'src/shared/snippet.ts',
        'export function f(el: HTMLElement) { el.textContent = "x"; }',
      ),
    ).toEqual([]);
  });
});

describe('content scripts make no network requests (PLAN 3.10 rule 2)', () => {
  it.each([
    ['fetch', 'void fetch("https://example.com");', 'no-restricted-globals'],
    ['XMLHttpRequest', 'export const x = new XMLHttpRequest();', 'no-restricted-globals'],
    ['WebSocket', 'export const w = new WebSocket("wss://example.com");', 'no-restricted-globals'],
    ['EventSource', 'export const e = new EventSource("/x");', 'no-restricted-globals'],
    ['navigator.sendBeacon', 'navigator.sendBeacon("/x");', 'no-restricted-properties'],
    ['window.fetch', 'void window.fetch("/x");', 'no-restricted-properties'],
    [
      'the engine',
      'import { ClaudeEngine } from "../engine/claude"; export { ClaudeEngine };',
      'no-restricted-imports',
    ],
    [
      'the background',
      'import { createRouter } from "../background/router"; export { createRouter };',
      'no-restricted-imports',
    ],
    [
      'the SDK',
      'import Anthropic from "@anthropic-ai/sdk"; export { Anthropic };',
      'no-restricted-imports',
    ],
  ])('bans %s in src/content', async (_name, code, rule) => {
    expect(await rulesFor('src/content/snippet.ts', code)).toContain(rule);
    expect(await rulesFor('src/entrypoints/content/snippet.ts', code)).toContain(rule);
  });

  it('allows fetch outside content scripts (the background calls the API)', async () => {
    expect(
      await rulesFor('src/background/snippet.ts', 'void fetch("https://example.com");'),
    ).toEqual([]);
  });
});

describe('the API key stays in the background (PLAN 3.10 rule 1)', () => {
  const importSecrets =
    'import { createSecretStore } from "../background/secrets"; export { createSecretStore };';

  it('bans the secret store outside the background', async () => {
    expect(await rulesFor('src/entrypoints/options/snippet.ts', importSecrets)).toContain(
      'no-restricted-imports',
    );
    expect(await rulesFor('src/shared/snippet.ts', importSecrets)).toContain(
      'no-restricted-imports',
    );
    expect(await rulesFor('src/engine/snippet.ts', importSecrets)).toContain(
      'no-restricted-imports',
    );
  });

  it('allows it in the background', async () => {
    expect(
      await rulesFor(
        'src/background/snippet.ts',
        'import { createSecretStore } from "./secrets"; export { createSecretStore };',
      ),
    ).toEqual([]);
    expect(await rulesFor('src/entrypoints/background.ts', importSecrets)).toEqual([]);
  });

  it('allows the SDK only in the engine', async () => {
    const importSdk = 'import Anthropic from "@anthropic-ai/sdk"; export { Anthropic };';
    expect(await rulesFor('src/engine/claude.ts', importSdk)).toEqual([]);
    expect(await rulesFor('src/engine/errors.ts', importSdk)).toEqual([]);
    expect(await rulesFor('src/engine/other.ts', importSdk)).toContain('no-restricted-imports');
    expect(await rulesFor('src/background/snippet.ts', importSdk)).toContain(
      'no-restricted-imports',
    );
    expect(await rulesFor('src/entrypoints/options/snippet.ts', importSdk)).toContain(
      'no-restricted-imports',
    );
  });
});

describe('logging (PLAN 3.10 rule 6)', () => {
  it('bans console in src except the logger', async () => {
    expect(await rulesFor('src/background/snippet.ts', 'console.log("x");')).toContain(
      'no-console',
    );
    expect(await rulesFor('src/shared/log.ts', 'console.log("x");')).not.toContain('no-console');
  });
});
