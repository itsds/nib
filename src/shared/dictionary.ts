import { MAX_DICTIONARY_ENTRIES, MAX_DICTIONARY_WORD } from './constants';

/**
 * Your dictionary (docs/PLAN.md task 4.3): words and short phrases Nib never
 * flags. Pure functions shared by the background (a card's "Add to
 * dictionary", the context menu) and the options page (add, remove, search,
 * import, export). Matching is case-insensitive; a word keeps the case you
 * typed. The list holds at most MAX_DICTIONARY_ENTRIES entries when adding;
 * a migration never cuts one (EXT-12).
 */

/** One entry as you typed it, trimmed, or null when it isn't one line of 1–64 characters. */
export function normalizeWord(text: string): string | null {
  const word = text.trim().replace(/\s+/g, ' ');
  if (!word || word.length > MAX_DICTIONARY_WORD || /[\r\n]/.test(text.trim())) return null;
  return word;
}

export interface AddResult {
  dictionary: string[];
  added: number;
  /** Already in the dictionary (in any case), or twice in what was added. */
  existing: number;
  /** Not one line of 1–64 characters. */
  invalid: number;
  /** Left out because the dictionary is full. */
  full: number;
}

/** Add words at the end, keeping the order you added them in. Never changes what is there. */
export function addWords(
  dictionary: readonly string[],
  words: readonly string[],
  max = MAX_DICTIONARY_ENTRIES,
): AddResult {
  const next = [...dictionary];
  const seen = new Set(dictionary.map((w) => w.toLocaleLowerCase()));
  const result = { added: 0, existing: 0, invalid: 0, full: 0 };
  for (const raw of words) {
    const word = normalizeWord(raw);
    if (word === null) {
      result.invalid += 1;
      continue;
    }
    const key = word.toLocaleLowerCase();
    if (seen.has(key)) {
      result.existing += 1;
      continue;
    }
    if (next.length >= max) {
      result.full += 1;
      continue;
    }
    seen.add(key);
    next.push(word);
    result.added += 1;
  }
  return { dictionary: next, ...result };
}

/** Remove a word, in any case. */
export function removeWord(dictionary: readonly string[], word: string): string[] {
  const key = word.toLocaleLowerCase();
  return dictionary.filter((w) => w.toLocaleLowerCase() !== key);
}

/** The words that contain `query` (any case), in alphabetical order. */
export function searchDictionary(dictionary: readonly string[], query: string): string[] {
  const needle = query.trim().toLocaleLowerCase();
  return dictionary
    .filter((w) => w.toLocaleLowerCase().includes(needle))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** An imported word list: one entry per line; blank lines are skipped. */
export function parseDictionaryFile(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
}

/** The dictionary as a text file: one entry per line, in alphabetical order. */
export function dictionaryFileText(dictionary: readonly string[]): string {
  const sorted = searchDictionary(dictionary, '');
  return sorted.length ? `${sorted.join('\n')}\n` : '';
}

/** "3 words", "1 word". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** What an import did, in a sentence or two (task 4.3). */
export function describeImport(out: Omit<AddResult, 'dictionary'>): string {
  const parts = [`Added ${plural(out.added, 'word')}.`];
  if (out.existing) parts.push(`${plural(out.existing, 'was', 'were')} already there.`);
  if (out.invalid) parts.push(`Skipped ${out.invalid} (more than 64 characters).`);
  if (out.full) parts.push(`${out.full} didn't fit: the dictionary is full.`);
  return parts.join(' ');
}
