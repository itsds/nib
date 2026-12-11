// Checks production builds against docs/PLAN.md sections 3.9 and 3.10: the
// Chrome build and, since Phase 6a, the Firefox build, with Firefox's own
// manifest fields.
// Usage: node scripts/verify-build.mjs [dir ...]   (default: both builds)
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { CLIPBOARD_READS } from './clipboard-reads.mjs';
import { DEBUG_MARKERS } from './debug-markers.mjs';

/** The add-on ID AMO signs Nib under (wxt.config.ts). Permanent: a change makes another add-on. */
const GECKO_ID = 'nib@itsds';

const BUILDS = [
  { dir: '.output/chrome-mv3', script: 'npm run build' },
  { dir: '.output/firefox-mv3', script: 'npm run build:firefox' },
];
const dirs = process.argv.length > 2 ? process.argv.slice(2) : BUILDS.map((b) => b.dir);

let failed = false;
for (const dir of dirs) {
  const exists = await access(path.join(dir, 'manifest.json')).then(
    () => true,
    () => false,
  );
  if (!exists) {
    const how = BUILDS.find((b) => path.resolve(b.dir) === path.resolve(dir))?.script;
    console.error(`verify-build: no build in ${dir}${how ? `. Run \`${how}\` first.` : ''}`);
    failed = true;
    continue;
  }
  if (!(await verify(dir))) failed = true;
}
if (failed) process.exit(1);

async function verify(dir) {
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
  // Phase 6b (DSK-34, DSK-41): the desktop helper's permission is optional, asked
  // for when you turn it on; never required (only the desktop E2E's own build).
  check(
    same(manifest.optional_permissions, ['nativeMessaging']),
    `optional_permissions must be exactly nativeMessaging (got ${manifest.optional_permissions})`,
  );
  // PLAN 3.10 rule 13 (Phase 6d, CLP-16): Nib never reads the clipboard. No
  // clipboard permission, required or optional; Copy is a click.
  check(
    ![...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? [])].some((p) =>
      /^clipboard/i.test(p),
    ),
    'CLP-16: no clipboardRead or clipboardWrite permission, required or optional (rule 13)',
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

  // Phase 6a: Firefox's own fields, and none of them in Chrome's build.
  const firefox = manifest.browser_specific_settings?.gecko !== undefined;
  if (firefox) {
    const gecko = manifest.browser_specific_settings.gecko;
    check(gecko.id === GECKO_ID, `gecko.id must stay ${GECKO_ID} (FFX-10; got ${gecko.id})`);
    check(
      gecko.strict_min_version === '142.0',
      'gecko.strict_min_version must be 142.0 (data-consent key on desktop and Android)',
    );
    const required = gecko.data_collection_permissions?.required ?? [];
    check(
      same(required, ['websiteContent', 'personalCommunications']),
      'data_collection_permissions.required must be websiteContent and personalCommunications (FFX-10)',
    );
    check(
      Array.isArray(manifest.background?.scripts) &&
        manifest.background.scripts.length > 0 &&
        manifest.background.service_worker === undefined &&
        manifest.background.persistent !== true,
      'Firefox runs Nib as an event page: background.scripts, no service_worker, not persistent (FFX-02)',
    );
    // FFX-09: no upgrade-insecure-requests (LanguageTool on http://localhost),
    // and scripts only from Nib itself (PLAN 3.10, rule 9).
    check(
      manifest.content_security_policy?.extension_pages === "script-src 'self'",
      "content_security_policy.extension_pages must be exactly script-src 'self' (FFX-09)",
    );
  } else {
    check(
      typeof manifest.background?.service_worker === 'string',
      'Chrome runs Nib as a service worker',
    );
    check(!manifest.browser_specific_settings, 'no browser_specific_settings in the Chrome build');
    check(!manifest.content_security_policy, "the Chrome build keeps Chrome's default policy");
  }

  /** LanguageTool's check API (src/engine/languagetool.ts, CHECK_PATH). */
  const LANGUAGETOOL_PATH = '/v2/check';
  let backgroundCallsLanguageTool = false;
  let backgroundConnectsNative = false;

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
    check(
      !code.includes('nib.mock.'),
      `${name}: the mock engine must not ship in production builds`,
    );
    check(
      !code.includes('nibTest'),
      `${name}: the E2E test hook must not ship in production builds`,
    );
    // PLAN 3.10 rule 13 (CLP-16): text comes in only through a paste you make.
    for (const [read, pattern] of CLIPBOARD_READS) {
      check(!pattern.test(code), `${name}: Nib never reads the clipboard (rule 13; found ${read})`);
    }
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
      // PLAN 3.10 rule 14 (Phase 6b, DSK-41): only the background holds the helper's port.
      check(
        !code.includes('connectNative'),
        `${name}: only the background may connect to the desktop helper`,
      );
    } else {
      backgroundCallsLanguageTool = code.includes(LANGUAGETOOL_PATH);
      backgroundConnectsNative = code.includes('connectNative');
    }
  }
  // The check above means something only if the background does hold the path.
  check(
    backgroundConnectsNative,
    'background.js must hold connectNative (the desktop helper, Phase 6b)',
  );
  check(
    backgroundCallsLanguageTool,
    `background.js must hold ${LANGUAGETOOL_PATH} (the LanguageTool engine)`,
  );

  if (failures.length) {
    console.error(`verify-build: ${failures.length} problem(s) in ${dir}`);
    for (const f of failures) console.error(`  - ${f}`);
    return false;
  }
  console.log(`verify-build: ${dir} (${firefox ? 'Firefox' : 'Chrome'}) matches PLAN 3.9 and 3.10`);
  return true;
}
