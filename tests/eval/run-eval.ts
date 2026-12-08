/**
 * Prompt-quality eval (docs/TESTING.md section 5): `npm run eval`.
 *
 * The only script that may call the real API; unit and E2E tests never do.
 * Without ANTHROPIC_API_KEY it sends nothing. `npm run eval -- --dry-run`
 * checks the dataset and the harness and estimates the cost, for free.
 *
 * Node runs this file as is (type stripping). The eval itself
 * (tests/eval/eval.ts) imports Nib's source, which Vite's module runner
 * loads the way the extension build does.
 */
import path from 'node:path';
import { runnerImport } from 'vite';
import type * as Eval from './eval';

const root = path.resolve(import.meta.dirname, '../..');
const { module } = await runnerImport<typeof Eval>(path.join(root, 'tests/eval/eval.ts'), {
  root,
  configFile: false,
  logLevel: 'error',
});
process.exitCode = await module.main(process.argv.slice(2), process.env);
