// Checks a production build against docs/PLAN.md sections 3.9 and 3.10.
// Usage: node scripts/verify-build.mjs [.output/chrome-mv3]
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { DEBUG_MARKERS } from './debug-markers.mjs';

const dir = process.argv[2] ?? '.output/chrome-mv3';
const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

const manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
const same = (a = [], b = []) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

check(manifest.manifest_version === 3, 'manifest_version must be 3');
check(manifest.name === 'Nib', 'name must be Nib');
check(
  same(manifest.permissions, ['storage', 'scripting', 'activeTab', 'contextMenus']),
  `permissions must be exactly storage, scripting, activeTab, contextMenus (got ${manifest.permissions})`,
);
check(
  same(manifest.host_permissions, ['https://api.anthropic.com/*']),
  'host_permissions must be only https://api.anthropic.com/*',
);
check(
  same(manifest.optional_host_permissions, ['https://*/*', 'http://*/*']),
  'optional_host_permissions must be https://*/* and http://*/*',
);
check(!manifest.content_scripts, 'no static content scripts (they are registered at runtime)');
check(!manifest.web_accessible_resources, 'no web_accessible_resources');
check(!manifest.externally_connectable, 'no externally_connectable (pages must not message Nib)');
check(
  same(Object.keys(manifest.commands ?? {}), ['open-panel', 'next-issue', 'toggle-site']),
  'commands must be open-panel, next-issue, toggle-site',
);
check(
  manifest.commands?.['open-panel']?.suggested_key?.default === 'Ctrl+Shift+Space',
  'open-panel defaults to Ctrl+Shift+Space',
);
// EXT-13: Chrome 158 keeps Alt+Shift+N for itself and leaves the command without a key.
check(
  manifest.commands?.['next-issue']?.suggested_key?.default === 'Alt+Shift+J',
  'next-issue defaults to Alt+Shift+J',
);
check(!manifest.commands?.['toggle-site']?.suggested_key, 'toggle-site has no default key');
// EXT-05: Chrome's default. Off in incognito until you allow it; then one Nib
// (one background, one set of settings) serves both, and the check cache
// lives in memory only (storage.session).
check(
  manifest.incognito === undefined || manifest.incognito === 'spanning',
  'EXT-05: incognito stays spanning (one Nib, nothing kept on disk from incognito text)',
);

/** LanguageTool's check API (src/engine/languagetool.ts, CHECK_PATH). */
const LANGUAGETOOL_PATH = '/v2/check';
let backgroundCallsLanguageTool = false;

async function* files(root) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (/\.(js|html)$/.test(entry.name)) yield full;
  }
}

for await (const file of files(dir)) {
  const code = await readFile(file, 'utf8');
  const name = path.relative(dir, file);
  check(!code.includes('nib.mock.'), `${name}: the mock engine must not ship in production builds`);
  check(!code.includes('nibTest'), `${name}: the E2E test hook must not ship in production builds`);
  // The developer debug overlay (task 2.12): its storage key, its test IDs and its popup switch.
  for (const marker of DEBUG_MARKERS) {
    check(
      !code.includes(marker),
      `${name}: the debug overlay must not ship in production (${marker})`,
    );
  }
  if (name !== 'background.js') {
    check(!code.includes('nib.secret.'), `${name}: only the background may touch the API key`);
    check(
      !code.includes('anthropic-version'),
      `${name}: only the background may use the Claude SDK`,
    );
    // PLAN 3.10 rule 11 (Phase 6c): only the background calls your LanguageTool server.
    check(
      !code.includes(LANGUAGETOOL_PATH),
      `${name}: only the background may call the LanguageTool server`,
    );
  } else {
    backgroundCallsLanguageTool = code.includes(LANGUAGETOOL_PATH);
  }
}
// The check above means something only if the background does hold the path.
check(
  backgroundCallsLanguageTool,
  `background.js must hold ${LANGUAGETOOL_PATH} (the LanguageTool engine)`,
);

if (failures.length) {
  console.error(`verify-build: ${failures.length} problem(s) in ${dir}`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`verify-build: ${dir} matches PLAN 3.9 and 3.10`);
