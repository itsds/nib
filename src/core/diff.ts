/**
 * Word-level diff for the rewrite panel's "Show changes" toggle (docs/PLAN.md
 * section 3.4, step 5). Pure. Tokens are words, runs of whitespace and single
 * punctuation marks. The common start and end are trimmed first; the middle
 * uses an LCS table when it's small enough, otherwise it is shown as one
 * deletion and one insertion (still correct, just coarser).
 */

export type DiffPart = { type: 'same' | 'add' | 'del'; text: string };

/** Above this many table cells the middle is shown coarsely (keeps the panel fast). */
export const MAX_DIFF_CELLS = 2_000_000;

export function tokenize(text: string): string[] {
  return text.match(/\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_]/gu) ?? [];
}

function push(parts: DiffPart[], type: DiffPart['type'], text: string): void {
  if (!text) return;
  const last = parts.at(-1);
  if (last?.type === type) last.text += text;
  else parts.push({ type, text });
}

function lcsDiff(a: string[], b: string[], parts: DiffPart[]): void {
  const n = a.length;
  const m = b.length;
  // table[i][j] = LCS length of a[i:] and b[j:], flattened.
  const table = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  // Indices stay inside the table and the token arrays, so these reads always hit.
  const cell = (i: number, j: number) => table[at(i, j)] as number;
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[at(i, j)] =
        a[i] === b[j] ? cell(i + 1, j + 1) + 1 : Math.max(cell(i + 1, j), cell(i, j + 1));
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push(parts, 'same', a[i] as string);
      i += 1;
      j += 1;
    } else if (cell(i + 1, j) >= cell(i, j + 1)) {
      push(parts, 'del', a[i] as string);
      i += 1;
    } else {
      push(parts, 'add', b[j] as string);
      j += 1;
    }
  }
  push(parts, 'del', a.slice(i).join(''));
  push(parts, 'add', b.slice(j).join(''));
}

export function wordDiff(before: string, after: string): DiffPart[] {
  const a = tokenize(before);
  const b = tokenize(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const parts: DiffPart[] = [];
  push(parts, 'same', a.slice(0, start).join(''));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if ((midA.length + 1) * (midB.length + 1) <= MAX_DIFF_CELLS) lcsDiff(midA, midB, parts);
  else {
    push(parts, 'del', midA.join(''));
    push(parts, 'add', midB.join(''));
  }
  push(parts, 'same', a.slice(endA).join(''));
  return parts;
}
