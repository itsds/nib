/**
 * Exact offset maps between two versions of a text (docs/PLAN.md task 2.2).
 * Pure, no DOM.
 *
 * A map is a list of spans, in order and without gaps, on both sides. A
 * `same` span copies characters one to one. Any other span replaces
 * `srcLen` characters with `dstLen` (either may be 0): a removed zero-width
 * character, a composed accent, an ellipsis spelled out as three dots.
 *
 * Offsets inside a replaced span have no exact partner, so the caller says
 * which side to take: `start` (before the span) or `end` (after it). For an
 * offset that several source offsets map to (around a removed character),
 * `start` gives the first and `end` the last.
 */

export type Bias = 'start' | 'end';

export interface Span {
  src: number;
  dst: number;
  srcLen: number;
  dstLen: number;
  /** One to one: srcLen === dstLen and the characters are copied. */
  same: boolean;
}

/** Map offsets from a source text to a target text and back. */
export interface OffsetMap {
  readonly source: string;
  readonly target: string;
  toTarget(offset: number, bias?: Bias): number;
  toSource(offset: number, bias?: Bias): number;
}

function clamp(value: number, max: number): number {
  return Math.min(Math.max(0, value), max);
}

/** The offset on the other side, for an offset that lies within (or at an edge of) `span`. */
function across(
  offset: number,
  from: number,
  fromLen: number,
  to: number,
  toLen: number,
  same: boolean,
  bias: Bias,
): number {
  if (same) return to + (offset - from);
  if (offset === from) return to;
  if (offset === from + fromLen) return to + toLen;
  return bias === 'start' ? to : to + toLen;
}

export class IndexMap implements OffsetMap {
  readonly #spans: readonly Span[];

  constructor(
    readonly source: string,
    readonly target: string,
    spans: readonly Span[],
  ) {
    this.#spans = spans.length
      ? spans
      : [{ src: 0, dst: 0, srcLen: source.length, dstLen: target.length, same: false }];
  }

  static identity(text: string): IndexMap {
    return new IndexMap(text, text, [
      { src: 0, dst: 0, srcLen: text.length, dstLen: text.length, same: true },
    ]);
  }

  get spans(): readonly Span[] {
    return this.#spans;
  }

  /**
   * Spans whose `key` range contains `offset` (edges included), as the
   * first and last index. Binary search: spans are sorted on both sides.
   */
  #find(offset: number, side: 'src' | 'dst'): [number, number] {
    const spans = this.#spans;
    const lenKey = side === 'src' ? 'srcLen' : 'dstLen';
    // First span that ends at or after `offset`.
    let lo = 0;
    let hi = spans.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const span = spans[mid] as Span;
      if (span[side] + span[lenKey] < offset) lo = mid + 1;
      else hi = mid;
    }
    const first = lo;
    let last = first;
    while (last + 1 < spans.length && (spans[last + 1] as Span)[side] <= offset) last += 1;
    return [first, last];
  }

  toTarget(offset: number, bias: Bias = 'start'): number {
    const at = clamp(offset, this.source.length);
    const [first, last] = this.#find(at, 'src');
    const span = this.#spans[bias === 'start' ? first : last] as Span;
    return across(at, span.src, span.srcLen, span.dst, span.dstLen, span.same, bias);
  }

  toSource(offset: number, bias: Bias = 'start'): number {
    const at = clamp(offset, this.target.length);
    const [first, last] = this.#find(at, 'dst');
    const span = this.#spans[bias === 'start' ? first : last] as Span;
    return across(at, span.dst, span.dstLen, span.src, span.srcLen, span.same, bias);
  }
}

/** Builds an IndexMap from a source text, left to right. */
export class IndexMapBuilder {
  readonly #source: string;
  readonly #spans: Span[] = [];
  #src = 0;
  #target = '';

  constructor(source: string) {
    this.#source = source;
  }

  /** Copy the next `count` source characters as they are. */
  keep(count: number): this {
    if (count <= 0) return this;
    const last = this.#spans.at(-1);
    const text = this.#source.slice(this.#src, this.#src + count);
    if (last?.same && last.src + last.srcLen === this.#src) {
      last.srcLen += count;
      last.dstLen += count;
    } else {
      this.#spans.push({
        src: this.#src,
        dst: this.#target.length,
        srcLen: count,
        dstLen: count,
        same: true,
      });
    }
    this.#src += count;
    this.#target += text;
    return this;
  }

  /** Replace the next `count` source characters with `text` (either may be empty). */
  replace(count: number, text: string): this {
    if (count <= 0 && !text) return this;
    if (count > 0 && this.#source.slice(this.#src, this.#src + count) === text) {
      return this.keep(count);
    }
    this.#spans.push({
      src: this.#src,
      dst: this.#target.length,
      srcLen: count,
      dstLen: text.length,
      same: false,
    });
    this.#src += count;
    this.#target += text;
    return this;
  }

  build(): IndexMap {
    // Anything not consumed yet is kept.
    this.keep(this.#source.length - this.#src);
    return new IndexMap(this.#source, this.#target, this.#spans);
  }
}

/** `first` then `second`: source of `first` to target of `second`. */
export function composeMaps(first: OffsetMap, second: OffsetMap): OffsetMap {
  return {
    source: first.source,
    target: second.target,
    toTarget: (offset, bias = 'start') => second.toTarget(first.toTarget(offset, bias), bias),
    toSource: (offset, bias = 'start') => first.toSource(second.toSource(offset, bias), bias),
  };
}
