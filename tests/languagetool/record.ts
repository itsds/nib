/**
 * Re-record the LanguageTool replies in `replies/` from a real server
 * (task 6c.2): `npm run record:languagetool -- --url http://localhost:8081`.
 * Sends only the fixed texts in `cases.ts` and the Test connection sentence.
 *
 * Node runs this file as is (type stripping); Nib's source is loaded through
 * Vite's module runner, as the eval does.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runnerImport } from 'vite';
import type * as Engine from '../../src/engine/languagetool';
import type * as Cases from './cases';

const root = path.resolve(import.meta.dirname, '../..');
const load = async <T>(file: string) =>
  (await runnerImport<T>(path.join(root, file), { root, configFile: false, logLevel: 'error' }))
    .module;
const engine = await load<typeof Engine>('src/engine/languagetool.ts');
const { CASES } = await load<typeof Cases>('tests/languagetool/cases.ts');

const at = process.argv.indexOf('--url');
const url = (at >= 0 ? process.argv[at + 1] : undefined) ?? 'http://localhost:8081';
const out = path.join(import.meta.dirname, 'replies');
await mkdir(out, { recursive: true });

async function record(name: string, body: URLSearchParams): Promise<void> {
  const response = await fetch(`${url}/v2/check`, { method: 'POST', body });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const json: unknown = await response.json();
  if (!engine.parseReply(json)) throw new Error(`${name}: not a LanguageTool reply`);
  await writeFile(path.join(out, `${name}.json`), `${JSON.stringify(json, null, 2)}\n`);
  console.log(`recorded ${name}`);
}

await record('test-connection', engine.checkBody(engine.TEST_TEXT, 'en-US', 'neutral'));
for (const c of CASES) {
  await record(c.name, engine.checkBody((c.contextBefore ?? '') + c.text, c.dialect, c.formality));
}
