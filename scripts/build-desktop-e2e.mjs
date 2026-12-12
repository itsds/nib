// Builds what the desktop E2E (Phase 6b, task 6b.12) loads:
// - the extension's desktop E2E build: MockEngine, `nativeMessaging` required
//   (NIB_DESKTOP_E2E=1, wxt.config.ts) -> .output/chrome-mv3-e2e-desktop
// - the helper for this system (the bridge the browser starts, and the CLI
//   that writes its host manifest) and the scripted tray
//   -> .output/helper-e2e/nib-helper and nib-fake-tray
// Usage: node scripts/build-desktop-e2e.mjs   (Go 1.26 on PATH, or GO=/path/to/go)
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const exe = process.platform === 'win32' ? '.exe' : '';
const out = path.join(root, '.output', 'helper-e2e');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    // npx is a script on Windows.
    shell: process.platform === 'win32',
    ...options,
  });
  if (result.error) {
    console.error(`build-desktop-e2e: ${command} didn't start: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('npx', ['wxt', 'build', '--mode', 'e2e'], {
  env: { ...process.env, NIB_DESKTOP_E2E: '1' },
});

const go = process.env.GO ?? 'go';
for (const command of ['nib-helper', 'nib-fake-tray']) {
  run(go, ['build', '-o', path.join(out, command + exe), `./cmd/${command}`], {
    cwd: path.join(root, 'helper'),
  });
}
