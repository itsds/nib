import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CASES, type RecordedCase } from './cases';

/** A reply recorded from a real LanguageTool 6.8 server (`replies/<name>.json`). */
export function recorded(name: string): unknown {
  return JSON.parse(
    readFileSync(path.join(import.meta.dirname, 'replies', `${name}.json`), 'utf8'),
  );
}

export function recordedCase(name: string): RecordedCase {
  const found = CASES.find((c) => c.name === name);
  if (!found) throw new Error(`No recorded case ${name}`);
  return found;
}
