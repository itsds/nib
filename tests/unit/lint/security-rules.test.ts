import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { CLIPBOARD_READS } from '../../../scripts/clipboard-reads.mjs';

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

describe('Nib never reads the clipboard (PLAN 3.10 rule 13, Phase 6d)', () => {
  it.each([
    ['navigator.clipboard.readText', 'void navigator.clipboard.readText();'],
    ['navigator.clipboard.read', 'void navigator.clipboard.read();'],
    ['execCommand("paste")', 'document.execCommand("paste");'],
  ])('CLP-16: bans %s everywhere in src', async (_name, code) => {
    for (const path of [
      'src/content/snippet.ts',
      'src/entrypoints/popup/snippet.ts',
      'src/background/snippet.ts',
      'src/shared/snippet.ts',
    ]) {
      expect(await rulesFor(path, code), path).toContain('no-restricted-syntax');
    }
  });

  it('CLP-16: still allows writing the clipboard (Copy) and the tests that read it back', async () => {
    expect(
      await rulesFor('src/content/snippet.ts', 'void navigator.clipboard.writeText("x");'),
    ).toEqual([]);
    expect(
      await rulesFor('src/content/snippet.ts', 'export const ok = document.execCommand("copy");'),
    ).toEqual([]);
    expect(await rulesFor('tests/e2e/snippet.ts', 'void navigator.clipboard.readText();')).toEqual(
      [],
    );
  });
});

describe("verify:build's clipboard check (PLAN 3.10 rule 13, CLP-16)", () => {
  const found = (code: string) =>
    CLIPBOARD_READS.filter(([, pattern]) => pattern.test(code)).map(([name]) => name);

  it('CLP-16: finds every clipboard read, as minified bundles write them', () => {
    expect(found('navigator.clipboard.readText().then(a)')).toEqual(['readText']);
    expect(found('e.readText()')).toEqual(['readText']);
    expect(found('await navigator.clipboard.read()')).toEqual(['clipboard.read']);
    expect(found('n.clipboard . read()')).toEqual(['clipboard.read']);
    expect(found('document.execCommand("paste")')).toEqual(["execCommand('paste')"]);
    expect(found("document.execCommand( 'paste' )")).toEqual(["execCommand('paste')"]);
    expect(found('document.execCommand(`paste`)')).toEqual(["execCommand('paste')"]);
  });

  it('CLP-16: leaves Copy alone: writing the clipboard is allowed', () => {
    expect(found('navigator.clipboard.writeText(t)')).toEqual([]);
    expect(found('navigator.clipboard.write([item])')).toEqual([]);
    expect(found('document.execCommand("copy")')).toEqual([]);
    expect(found('e.clipboardData.setData("text/plain", t)')).toEqual([]);
    expect(found('reader.readTextFile(f); clipboardReady.reading')).toEqual([]);
  });
});

describe('only the background holds the desktop helper’s port (PLAN 3.10 rule 14, Phase 6b)', () => {
  const connect = [
    'declare const chrome: { runtime: { connectNative(name: string): unknown } };',
    'export const port = chrome.runtime.connectNative("com.itsds.nib");',
  ].join('\n');

  it.each([
    'src/content/snippet.ts',
    'src/entrypoints/content/snippet.ts',
    'src/entrypoints/options/snippet.tsx',
    'src/entrypoints/popup/snippet.tsx',
    'src/shared/snippet.ts',
    'src/engine/snippet.ts',
  ])('DSK-41: %s cannot call connectNative', async (path) => {
    expect(await rulesFor(path, connect)).toContain('no-restricted-syntax');
  });

  it('DSK-41: the background may, and its other bans still hold there', async () => {
    for (const path of ['src/background/desktop.ts', 'src/entrypoints/background.ts']) {
      expect(await rulesFor(path, connect)).toEqual([]);
      expect(
        await rulesFor(path, 'export function f(el: HTMLElement) { el.innerHTML = "x"; }'),
      ).toContain('no-restricted-syntax');
    }
  });
});

describe('on canvas editors Nib reads nothing (CLP-02, Phase 6d)', () => {
  it.each([
    ['the field watcher', 'import { createFieldWatcher } from "./fields/watcher";'],
    ['eligibility', 'import { fieldFor } from "./fields/eligibility";'],
    ['the scope', 'import { extractScope } from "./scope";'],
    ['the text reader', 'import { nodeText } from "./text";'],
    ['the text model', 'import { extract } from "./textmodel/extract";'],
    ['the adapters', 'import { createAdapterRegistry } from "./adapters/registry";'],
    ['the Applier', 'import { hideSpellcheck } from "./apply";'],
    ['the apply session', 'import { createApplySession } from "./apply-session";'],
    ['live checks', 'import { createLiveField } from "./live/field";'],
    ['the cards', 'import { createCards } from "./cards";'],
    ['the content script for other pages', 'import { startContent } from "./main";'],
  ])('CLP-02: the clipboard panel cannot import %s', async (_name, code) => {
    const rules = await rulesFor('src/content/clipboard-panel.ts', `${code} export {};`);
    expect(rules).toContain('no-restricted-imports');
  });

  it('CLP-02: the clipboard panel may use the panel, the layer and Copy', async () => {
    const code = [
      'import { createLayer } from "./layer";',
      'import { copyText } from "./clipboard";',
      'import { App } from "./ui/App";',
      'export { createLayer, copyText, App };',
    ].join('\n');
    expect(await rulesFor('src/content/clipboard-panel.ts', code)).toEqual([]);
  });
});
