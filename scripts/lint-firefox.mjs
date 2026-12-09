// Runs Mozilla's add-on linter (`web-ext lint`) on the Firefox build (Phase 6a,
// task 6a.1) and fails on any error, and on any warning that isn't one of the
// known ones below. Each known warning is explained in docs/SECURITY-REVIEW.md
// (Phase 6a).
// Usage: node scripts/lint-firefox.mjs [.output/firefox-mv3]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] ?? '.output/firefox-mv3';
if (!existsSync(path.join(dir, 'manifest.json'))) {
  console.error(`lint-firefox: no build in ${dir}. Run \`npm run build:firefox\` first.`);
  process.exit(2);
}

/**
 * Warnings that come from libraries and can't do harm in Nib: the code is in
 * the bundle, but Nib never reaches it in a way the warning is about.
 * `file` is a pattern on the bundle file's path.
 */
const KNOWN = [
  {
    code: 'UNSAFE_VAR_ASSIGNMENT',
    file: /^(chunks\/jsxRuntime-[\w-]+\.js|content-scripts\/content\.js)$/,
    why: "Preact's dangerouslySetInnerHTML; Nib never uses it, and ESLint bans innerHTML in Nib's code (PLAN 3.10, rule 3)",
  },
  {
    code: 'DANGEROUS_EVAL',
    file: /^(background\.js|chunks\/jsxRuntime-[\w-]+\.js|content-scripts\/content\.js)$/,
    why: "zod's test of whether `Function('')` is allowed; the extension's policy refuses it, so zod validates without it",
  },
];

const bin = path.resolve('node_modules/.bin/web-ext');
const run = spawnSync(
  bin,
  ['lint', '--source-dir', dir, '--self-hosted', '--output', 'json', '--boring'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
);
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  console.error('lint-firefox: web-ext lint gave no JSON report');
  console.error(run.stdout, run.stderr);
  process.exit(2);
}

const line = (m) => `${m.code} ${m.file ?? 'manifest.json'}: ${m.message}`;
const problems = [];
for (const error of report.errors ?? []) problems.push(`error: ${line(error)}`);
for (const warning of report.warnings ?? []) {
  const known = KNOWN.find((k) => k.code === warning.code && k.file.test(warning.file ?? ''));
  if (known) console.log(`known warning (${known.why}): ${line(warning)}`);
  else problems.push(`warning: ${line(warning)}`);
}
for (const notice of report.notices ?? []) console.log(`notice: ${line(notice)}`);

if (problems.length) {
  console.error(`lint-firefox: ${problems.length} problem(s) in ${dir}`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `lint-firefox: ${dir} has no errors and no unexplained warnings (${report.summary?.warnings ?? 0} known)`,
);
