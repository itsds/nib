import { hashText } from '../../core/hash';
import { type CheckUnit, checkUnits, paragraphs } from '../../core/segment';
import { MAX_BATCH } from '../../shared/constants';
import type { LiveIssue } from '../../shared/messages';

/**
 * The paragraph diff (docs/PLAN.md section 3.3, step 4; task 3.2). From the
 * field's text it finds the units worth checking: paragraphs with enough
 * words that aren't right-to-left (TXT-17, TXT-14), long ones split by
 * sentence (TXT-16). A unit whose text Nib has checked before reuses that
 * answer from the cache; only the others are sent, the ones you can see
 * first (TIM-06), in batches of at most 8 units or 6,000 characters. Pure.
 */

export interface PlannedUnit extends CheckUnit {
  /** The cache key: a hash of the unit's text and context, never the text (PLAN 3.10, rule 6). */
  key: string;
}

/** Every unit of a field's model text that a live check may send. Empty and short text gives none (TXT-17). */
export function unitsOf(text: string, blockBreaks: readonly number[] = []): PlannedUnit[] {
  const units: PlannedUnit[] = [];
  for (const paragraph of paragraphs(text, blockBreaks)) {
    if (paragraph.skip) continue;
    for (const unit of checkUnits(paragraph)) {
      units.push({ ...unit, key: unitKey(unit) });
    }
  }
  return units;
}

export function unitKey(unit: Pick<CheckUnit, 'text' | 'contextBefore'>): string {
  return `u${hashText(unit.text)}${unit.contextBefore ? `.${hashText(unit.contextBefore)}` : ''}`;
}

export interface Plan {
  /** Units whose answer is in the cache. */
  cached: PlannedUnit[];
  /** Units to send, one per key, the visible ones first, each group in text order. */
  fresh: PlannedUnit[];
}

export function planChecks(
  units: readonly PlannedUnit[],
  isCached: (key: string) => boolean,
  isVisible: (unit: PlannedUnit) => boolean = () => true,
): Plan {
  const cached: PlannedUnit[] = [];
  const seen = new Set<string>();
  const visible: PlannedUnit[] = [];
  const hidden: PlannedUnit[] = [];
  for (const unit of units) {
    if (isCached(unit.key)) {
      cached.push(unit);
      continue;
    }
    // The same text twice is sent once; both get the answer.
    if (seen.has(unit.key)) continue;
    seen.add(unit.key);
    (isVisible(unit) ? visible : hidden).push(unit);
  }
  return { cached, fresh: [...visible, ...hidden] };
}

/** The size a unit adds to a request. */
function sizeOf(unit: PlannedUnit): number {
  return unit.text.length + (unit.contextBefore?.length ?? 0);
}

/** Units in order, cut into requests of at most MAX_BATCH units and characters. */
export function batches(
  units: readonly PlannedUnit[],
  max: { paragraphs: number; chars: number } = MAX_BATCH,
): PlannedUnit[][] {
  const out: PlannedUnit[][] = [];
  let current: PlannedUnit[] = [];
  let chars = 0;
  for (const unit of units) {
    const size = sizeOf(unit);
    if (current.length && (current.length >= max.paragraphs || chars + size > max.chars)) {
      out.push(current);
      current = [];
      chars = 0;
    }
    current.push(unit);
    chars += size;
  }
  if (current.length) out.push(current);
  return out;
}

/**
 * The content side of the two-level cache: answers by unit key, for this
 * page only, in memory. Least recently used entries go first. Cleared when
 * settings change, so a new dictionary word or category applies (USR-06).
 */
export class IssueCache {
  readonly #entries = new Map<string, LiveIssue[]>();

  constructor(readonly max = 500) {}

  has(key: string): boolean {
    return this.#entries.has(key);
  }

  get(key: string): LiveIssue[] | undefined {
    const value = this.#entries.get(key);
    if (value === undefined) return undefined;
    // Most recently used goes last.
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  set(key: string, issues: LiveIssue[]): void {
    this.#entries.delete(key);
    this.#entries.set(key, issues);
    while (this.#entries.size > this.max) {
      const oldest = this.#entries.keys().next().value as string;
      this.#entries.delete(oldest);
    }
  }

  clear(): void {
    this.#entries.clear();
  }

  /**
   * Remove the issues that pass `test` from every answer: a word added to the
   * dictionary, a type turned off, a dismissed suggestion (USR-02, USR-03).
   */
  drop(test: (issue: LiveIssue) => boolean): void {
    for (const [key, issues] of this.#entries) {
      if (issues.some(test))
        this.#entries.set(
          key,
          issues.filter((issue) => !test(issue)),
        );
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}
