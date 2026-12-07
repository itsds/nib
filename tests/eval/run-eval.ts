/**
 * Prompt-quality eval (docs/TESTING.md section 5).
 *
 * The live check prompt, the dataset (tests/eval/dataset.jsonl) and the gates
 * arrive in Phase 3. Until then this script sends nothing and costs nothing.
 * It is the only script that may call the real API; unit and E2E tests never do.
 */
const message = [
  'Nib eval: nothing to run yet.',
  'The check prompt and its dataset arrive in Phase 3 (docs/PLAN.md).',
  'No request was sent and nothing was spent.',
].join('\n');

process.stdout.write(`${message}\n`);
