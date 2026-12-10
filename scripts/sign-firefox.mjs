// Signs the Firefox build as an unlisted add-on on addons.mozilla.org (AMO),
// so it installs for good in release Firefox (Phase 6a, task 6a.10; FFX-10).
// AMO keeps the add-on off its listings: only people you give the .xpi to
// can install it.
//
// Usage (docs/USAGE.md, section 14, "Signing your own copy"):
//   WEB_EXT_API_KEY=… WEB_EXT_API_SECRET=… npm run sign:firefox
//   npm run sign:firefox -- --dry-run   builds and checks everything; contacts nobody
//
// The credentials come from AMO's Developer Hub (Tools → Manage API Keys).
// web-ext reads them from those two environment variables; this script
// never prints them and never puts them on a command line.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const BUILD_DIR = '.output/firefox-mv3';
const ARTIFACTS_DIR = 'web-ext-artifacts';
const dryRun = process.argv.includes('--dry-run');
const unknown = process.argv.slice(2).filter((arg) => arg !== '--dry-run');
if (unknown.length > 0) {
  console.error(`sign-firefox: unknown option ${unknown.join(' ')}. Only --dry-run.`);
  process.exit(2);
}

function fail(message) {
  console.error(`sign-firefox: ${message}`);
  process.exit(1);
}

function step(title, command, args) {
  console.log(`\n▸ ${title}`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) fail(`${title} failed.`);
}

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

if (!dryRun) {
  const missing = ['WEB_EXT_API_KEY', 'WEB_EXT_API_SECRET'].filter(
    (name) => !process.env[name]?.trim(),
  );
  if (missing.length > 0) {
    fail(
      `${missing.join(' and ')} not set. Create them on addons.mozilla.org → ` +
        'Developer Hub → Tools → Manage API Keys, then see docs/USAGE.md, section 14 ("Signing your own copy"). ' +
        'To check everything without them: npm run sign:firefox -- --dry-run',
    );
  }
}

// AMO keeps the sources of every version, and a version number can be signed
// only once: sign what is committed, nothing half-done.
const git = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], {
  encoding: 'utf8',
});
if (git.status === 0 && git.stdout.trim() !== '') {
  const message = 'tracked files have uncommitted changes. Commit or stash them first.';
  if (dryRun) console.warn(`sign-firefox: warning: ${message}`);
  else fail(message);
}

// The build, and the sources zip AMO's reviewers rebuild it from.
step('Build and zip the Firefox version with its sources', 'npm', ['run', 'zip:firefox']);
step('Check the build (verify:build)', 'node', ['scripts/verify-build.mjs', BUILD_DIR]);
step("Mozilla's add-on linter (web-ext lint)", 'node', ['scripts/lint-firefox.mjs', BUILD_DIR]);

const manifest = JSON.parse(readFileSync(path.join(BUILD_DIR, 'manifest.json'), 'utf8'));
if (manifest.version !== version) {
  fail(`the build is ${manifest.version}, package.json says ${version}.`);
}
const sources = `.output/nib-${version}-sources.zip`;
if (!existsSync(sources)) fail(`${sources} is missing.`);

const args = [
  'sign',
  '--channel',
  'unlisted',
  '--source-dir',
  BUILD_DIR,
  '--artifacts-dir',
  ARTIFACTS_DIR,
  '--upload-source-code',
  sources,
  '--no-input',
];

const geckoId = manifest.browser_specific_settings?.gecko?.id;
console.log(`\nNib ${version} (${geckoId}) is ready to sign as an unlisted add-on.`);
if (dryRun) {
  console.log(`Dry run: AMO not contacted. The real run does: web-ext ${args.join(' ')}`);
  process.exit(0);
}

step(
  'Sign on addons.mozilla.org (unlisted; usually a few minutes)',
  path.resolve('node_modules/.bin/web-ext'),
  args,
);
console.log(
  `\nSigned. The .xpi is in ${ARTIFACTS_DIR}/. In Firefox: about:addons → the gear → ` +
    'Install Add-on From File…, then pick it.',
);
