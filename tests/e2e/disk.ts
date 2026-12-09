import type { Page } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * Scans Nib's stores in the Chrome profile for a word (rule 6 of PLAN 3.10:
 * no raw text on disk). Used by security.spec.ts (PRV-04, Claude) and
 * languagetool.spec.ts (LTE-20, LanguageTool).
 */

/** Put in storage.local on purpose, to show the scan finds what is on disk. */
export const CANARY = 'Zymurgatek';

/** Nib's own stores in a Chrome profile: storage.local and .sync, IndexedDB, Local Storage, its service worker. */
export const NIB_STORES = [
  'Local Extension Settings',
  'Sync Extension Settings',
  'Managed Extension Settings',
  'Extension State',
  'IndexedDB',
  'Local Storage',
  'Service Worker',
  'Storage',
];

async function files(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
}

/** Every file of Nib's stores that holds `word`, as UTF-8 or as UTF-16 (Local Storage). */
export async function filesWith(profile: string, word: string): Promise<string[]> {
  const needles = [Buffer.from(word, 'utf8'), Buffer.from(word, 'utf16le')];
  const found: string[] = [];
  for (const store of NIB_STORES) {
    for (const file of await files(path.join(profile, store))) {
      const bytes = await readFile(file).catch(() => null);
      if (bytes && needles.some((n) => bytes.includes(n))) found.push(path.relative(profile, file));
    }
  }
  return found;
}

export async function profilePath(page: Page): Promise<string> {
  await page.goto('chrome://version');
  const text = (await page.locator('#profile_path').textContent())?.trim();
  if (!text) throw new Error('no profile path on chrome://version');
  return text;
}
