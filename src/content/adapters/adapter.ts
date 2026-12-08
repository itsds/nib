import type { OffsetMap } from '../../core/indexmap';
import { applyEdit, minimalEdit } from '../../core/minimal-edit';
import { MAX_FIELD_CHARS_LIVE } from '../../shared/constants';
import type { ApplyOptions, ApplyResult } from '../apply';
import { deepActiveElement } from '../fields/detect';
import { timed } from '../perf';
import { type FieldKind, type IneligibleReason, eligibility } from '../fields/eligibility';
import type { Quirk } from './quirks';
import { valueOffsets } from '../textmodel/ranges';

/**
 * One editor field, as the rest of Nib sees it (docs/PLAN.md task 2.8). An
 * adapter reads the field's text, finds where a span of it is drawn, and
 * changes it through the Applier. All offsets are in model text
 * (core/normalize.ts); the adapter maps them to the field's own text.
 *
 * Nothing heavy runs in the field's event handlers: `input` and DOM changes
 * only bump a version number. Text is read when asked (`getText`) and kept
 * until the next change. Layout is read only in `rangeRects`, which callers
 * use in an animation-frame read phase (CLAUDE.md performance rule).
 */

export interface TextSnapshot {
  /** Bumps with every change the adapter sees. */
  version: number;
  /** The field's text as Nib reads it (DOM text): a text control's value, or extracted text. */
  dom: string;
  /** What the model sees (core/normalize.ts). */
  text: string;
  /** DOM text ↔ model text. */
  map: OffsetMap;
  /** Model offsets of the line breaks that end a block (paragraph boundaries, TXT-19). */
  blockBreaks: number[];
}

/** Model offsets [start, end). */
export interface Span {
  start: number;
  end: number;
}

export type LiveCheck = { on: true } | { on: false; reason: 'search' | 'too-long' };

export interface Change {
  version: number;
  /** An IME composition is in progress: wait for it to end (PLAN 3.3, step 3). */
  composing: boolean;
}

export type ReplaceResult =
  | ApplyResult
  /** The text at the span is no longer what the caller expected, or the span is outside it. Nothing changed. */
  | { status: 'stale' }
  /** The field became read-only, disabled or hidden (APL-12). Nothing changed. */
  | { status: 'blocked'; reason: IneligibleReason }
  /** The field left the page or the adapter was destroyed (FLD-13). */
  | { status: 'gone' }
  /** The replacement says what the span already says. Nothing changed. */
  | { status: 'unchanged' }
  /** The edit would change or remove an opaque island, a mention chip (APL-05). Nothing changed. */
  | { status: 'island' };

export interface ReplaceOptions {
  /** The model text the span must still hold. */
  expect?: string;
  /** Take one adjacent space with a deleted word (APL-06). Default true. */
  tidySpaces?: boolean;
}

export interface Adapter {
  readonly el: HTMLElement;
  readonly kind: FieldKind;
  readonly quirk: Quirk | null;
  /** Aborted when the adapter is destroyed: cancels its pending work (FLD-13). */
  readonly signal: AbortSignal;
  readonly destroyed: boolean;
  getText(): TextSnapshot;
  /** The selection or caret inside the field, while it has focus. */
  getSelection(): Span | null;
  /** Client rects of a span, one or more per line. Reads layout. */
  rangeRects(start: number, end: number): DOMRect[];
  /** Client rects of several spans, measured together (one layout for a text control). Reads layout. */
  spanRects(spans: readonly Span[]): DOMRect[][];
  /**
   * Replace a span with `text` through the Applier. Only the smallest part
   * that changes is edited (APL-04, APL-07), and the field's model text must
   * read back exactly as expected (APL-10).
   */
  replace(
    start: number,
    end: number,
    text: string,
    options?: ReplaceOptions,
  ): Promise<ReplaceResult>;
  liveCheck(): LiveCheck;
  /** Called once per batch of changes, after the change. Returns an unsubscribe. */
  onChange(listener: (change: Change) => void): () => void;
  /** Called in an animation frame after the field may have moved or resized. */
  onLayoutChange(listener: () => void): () => void;
  /** Observers and listeners still attached: 0 once destroyed (diagnostics and tests). */
  watching(): number;
  destroy(): void;
}

export interface AdapterOptions {
  /** Where Nib's own measuring elements go: inside Nib's layer, never in the page. */
  mirrorHost: () => HTMLElement;
  /** From eligibility: false for search boxes (FLD-02). Default true. */
  liveCheck?: boolean;
  /** What Nib knows about this editor or site (task 2.9). */
  quirk?: Quirk;
}

/** Change and layout tracking shared by every adapter. */
export abstract class BaseAdapter implements Adapter {
  abstract readonly kind: FieldKind;
  readonly #life = new AbortController();
  readonly #changeListeners = new Set<(change: Change) => void>();
  readonly #layoutListeners = new Set<() => void>();
  #version = 0;
  #composing = false;
  #notifyQueued = false;
  #layoutFrame = 0;
  #layout: { resize: ResizeObserver; stop: AbortController } | null = null;
  #cache: TextSnapshot | null = null;

  constructor(
    readonly el: HTMLElement,
    protected readonly options: AdapterOptions,
  ) {
    const { signal } = this.#life;
    el.addEventListener(
      'input',
      timed('input', () => this.changed()),
      { signal },
    );
    el.addEventListener('compositionstart', () => (this.#composing = true), { signal });
    el.addEventListener(
      'compositionend',
      () => {
        this.#composing = false;
        this.changed();
      },
      { signal },
    );
  }

  get quirk(): Quirk | null {
    return this.options.quirk ?? null;
  }

  get signal(): AbortSignal {
    return this.#life.signal;
  }

  get destroyed(): boolean {
    return this.#life.signal.aborted;
  }

  /** Something changed: bump the version now, tell listeners once per batch. */
  protected changed(): void {
    if (this.destroyed) return;
    this.#version += 1;
    this.#cache = null;
    if (this.#notifyQueued) return;
    this.#notifyQueued = true;
    queueMicrotask(
      timed('change', () => {
        this.#notifyQueued = false;
        if (this.destroyed) return;
        const change = { version: this.#version, composing: this.#composing };
        for (const listener of this.#changeListeners) listener(change);
      }),
    );
  }

  /** Notice changes that no event has reported yet (pending DOM mutations, a scripted value). */
  protected abstract sync(cached: TextSnapshot | null): void;
  /** Read the text afresh. */
  protected abstract read(): Omit<TextSnapshot, 'version'>;
  protected abstract selectionIn(snapshot: TextSnapshot): Span | null;
  protected abstract rectsAt(snapshot: TextSnapshot, domStart: number, domEnd: number): DOMRect[];
  /** Several DOM spans at once. The default measures each in turn. */
  protected rectsAtMany(snapshot: TextSnapshot, spans: readonly Span[]): DOMRect[][] {
    return spans.map((span) => this.rectsAt(snapshot, span.start, span.end));
  }
  protected abstract applyAt(
    snapshot: TextSnapshot,
    domStart: number,
    domEnd: number,
    text: string,
    options: ApplyOptions,
  ): Promise<ApplyResult>;
  /** Observers the subclass holds. */
  protected abstract ownWatching(): number;
  protected abstract cleanUp(): void;

  getText(): TextSnapshot {
    if (!this.destroyed) this.sync(this.#cache);
    if (!this.#cache) this.#cache = { ...this.read(), version: this.#version };
    return this.#cache;
  }

  /** True while the field (or something inside it) has focus. */
  protected focused(): boolean {
    const active = deepActiveElement(this.el.ownerDocument);
    return active !== null && (active === this.el || this.el.contains(active));
  }

  getSelection(): Span | null {
    if (this.destroyed || !this.focused()) return null;
    return this.selectionIn(this.getText());
  }

  rangeRects(start: number, end: number): DOMRect[] {
    if (this.destroyed || !this.el.isConnected) return [];
    const snapshot = this.getText();
    const dom = valueOffsets(snapshot.map, start, end);
    return this.rectsAt(snapshot, dom.start, dom.end);
  }

  spanRects(spans: readonly Span[]): DOMRect[][] {
    if (this.destroyed || !this.el.isConnected) return spans.map(() => []);
    const snapshot = this.getText();
    return this.rectsAtMany(
      snapshot,
      spans.map((span) => valueOffsets(snapshot.map, span.start, span.end)),
    );
  }

  async replace(
    start: number,
    end: number,
    text: string,
    options: ReplaceOptions = {},
  ): Promise<ReplaceResult> {
    if (this.destroyed || !this.el.isConnected) return { status: 'gone' };
    // APL-12: the field may have become read-only since. You accepted from a
    // card next to it, so it is on screen: only "hidden" is no reason to stop.
    const verdict = eligibility(this.el);
    if (!verdict.ok && verdict.reason !== 'hidden') {
      return { status: 'blocked', reason: verdict.reason };
    }
    const snapshot = this.getText();
    const outside = start < 0 || end < start || end > snapshot.text.length;
    if (
      outside ||
      (options.expect !== undefined && snapshot.text.slice(start, end) !== options.expect)
    ) {
      return { status: 'stale' };
    }
    // Only what really changes is edited: formatting and spaces around it stay.
    const minimal = minimalEdit(snapshot.text, start, end, text, {
      tidySpaces: options.tidySpaces ?? true,
    });
    if (!minimal.ok) return { status: minimal.reason };
    const { edit } = minimal;
    const expected = applyEdit(snapshot.text, edit);
    const dom = valueOffsets(snapshot.map, edit.start, edit.end);
    const apply: ApplyOptions = { exact: { read: () => this.getText().text, expected } };
    if (this.quirk?.strategies) apply.strategies = this.quirk.strategies;
    return this.applyAt(snapshot, dom.start, dom.end, edit.text, apply);
  }

  liveCheck(): LiveCheck {
    if (this.options.liveCheck === false) return { on: false, reason: 'search' };
    // FLD-19: too long to check live. Rewriting a selection still works.
    if (this.getText().dom.length > MAX_FIELD_CHARS_LIVE) return { on: false, reason: 'too-long' };
    return { on: true };
  }

  onChange(listener: (change: Change) => void): () => void {
    if (this.destroyed) return () => undefined;
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  onLayoutChange(listener: () => void): () => void {
    if (this.destroyed) return () => undefined;
    this.#layoutListeners.add(listener);
    this.#trackLayout();
    return () => {
      this.#layoutListeners.delete(listener);
      if (!this.#layoutListeners.size) this.#stopLayout();
    };
  }

  #queueLayout = (): void => {
    if (this.#layoutFrame || this.destroyed) return;
    this.#layoutFrame = requestAnimationFrame(() => {
      this.#layoutFrame = 0;
      for (const listener of this.#layoutListeners) listener();
    });
  };

  /** Started with the first layout listener: scrolling anywhere, resizing, fonts loading. */
  #trackLayout(): void {
    if (this.#layout) return;
    const view = this.el.ownerDocument.defaultView ?? window;
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, this.#life.signal]);
    const passive = { capture: true, passive: true, signal };
    view.addEventListener('scroll', this.#queueLayout, passive);
    view.addEventListener('resize', this.#queueLayout, passive);
    // Web fonts change text metrics when they arrive (missing in some test DOMs).
    const fonts: FontFaceSet | undefined = this.el.ownerDocument.fonts;
    fonts?.addEventListener('loadingdone', this.#queueLayout, { signal });
    const resize = new ResizeObserver(this.#queueLayout);
    resize.observe(this.el);
    this.#layout = { resize, stop };
  }

  #stopLayout(): void {
    if (!this.#layout) return;
    this.#layout.resize.disconnect();
    this.#layout.stop.abort();
    this.#layout = null;
    cancelAnimationFrame(this.#layoutFrame);
    this.#layoutFrame = 0;
  }

  watching(): number {
    if (this.destroyed) return this.ownWatching();
    // Field listeners count as one, layout tracking as one.
    return 1 + (this.#layout ? 1 : 0) + this.ownWatching();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.#life.abort();
    this.#stopLayout();
    this.#changeListeners.clear();
    this.#layoutListeners.clear();
    this.#cache = null;
    this.cleanUp();
  }
}
