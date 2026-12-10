import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { GECKO_ID, UUID } from './fixtures';

/**
 * Scans Nib's stores in the Firefox profile for a word (rule 6 of PLAN 3.10:
 * no raw text on disk), as tests/e2e/disk.ts does in Chrome's. Used by
 * security.spec.ts (PRV-04).
 *
 * Nib's stores in a Firefox profile: under `storage/default`, the folders of
 * its origin, `moz-extension+++<uuid>` (its IndexedDB, where the key is, and
 * any Local Storage or cache) and `moz-extension+++<uuid>^userContextId=…`
 * (storage.local); and `browser-extension-data/<gecko id>`, where older
 * Firefox kept storage.local.
 */

async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
}

async function nibStores(profile: string): Promise<string[]> {
  const origins = path.join(profile, 'storage', 'default');
  const names = await readdir(origins).catch(() => [] as string[]);
  return [
    ...names
      .filter((name) => name.startsWith(`moz-extension+++${UUID}`))
      .map((name) => path.join(origins, name)),
    path.join(profile, 'browser-extension-data', GECKO_ID),
  ];
}

/** Every file of Nib's stores that holds `word`, as UTF-8 or as UTF-16. */
export async function filesWith(profile: string, word: string): Promise<string[]> {
  const needles = [Buffer.from(word, 'utf8'), Buffer.from(word, 'utf16le')];
  const found: string[] = [];
  for (const store of await nibStores(profile)) {
    for (const file of await files(store)) {
      const bytes = await readFile(file).catch(() => null);
      if (bytes && needles.some((n) => bytes.includes(n))) {
        found.push(path.relative(profile, file).split(path.sep).join('/'));
      }
    }
  }
  return found;
}
