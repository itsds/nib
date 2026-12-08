import { normalizeText } from '../../core/normalize';
import { type ApplyOptions, type ApplyResult, applyRewrite } from '../apply';
import { type Mirror, type TextControl, createMirror } from '../textmodel/mirror';
import { type AdapterOptions, BaseAdapter, type Span, type TextSnapshot } from './adapter';

/**
 * `<textarea>` and single-line `<input>` (FLD-01, FLD-02). The DOM text is the
 * value itself, so offsets need no DOM walk. Text has no Range inside a text
 * control, so `rangeRects` measures a hidden copy in Nib's layer
 * (textmodel/mirror.ts).
 */
export class TextareaAdapter extends BaseAdapter {
  readonly kind;
  #mirror: Mirror | null = null;

  constructor(
    readonly control: TextControl,
    options: AdapterOptions,
  ) {
    super(control, options);
    this.kind = control instanceof HTMLTextAreaElement ? ('textarea' as const) : ('input' as const);
  }

  protected sync(cached: TextSnapshot | null): void {
    // A site can set the value from script, which fires no event.
    if (cached && cached.dom !== this.control.value) this.changed();
  }

  protected read(): Omit<TextSnapshot, 'version'> {
    const dom = this.control.value;
    const { text, map } = normalizeText(dom);
    // A text control has no blocks: paragraphs end at blank lines only.
    return { dom, text, map, blockBreaks: [] };
  }

  protected selectionIn(snapshot: TextSnapshot): Span | null {
    const { selectionStart, selectionEnd } = this.control;
    if (selectionStart === null || selectionEnd === null) return null;
    const start = snapshot.map.toTarget(selectionStart, 'start');
    return { start, end: Math.max(start, snapshot.map.toTarget(selectionEnd, 'end')) };
  }

  protected rectsAt(_snapshot: TextSnapshot, domStart: number, domEnd: number): DOMRect[] {
    this.#mirror ??= createMirror(this.options.mirrorHost());
    return this.#mirror.measure(this.control, domStart, domEnd);
  }

  protected override rectsAtMany(_snapshot: TextSnapshot, spans: readonly Span[]): DOMRect[][] {
    this.#mirror ??= createMirror(this.options.mirrorHost());
    return this.#mirror.measureAll(this.control, spans);
  }

  protected applyAt(
    _snapshot: TextSnapshot,
    domStart: number,
    domEnd: number,
    text: string,
    options: ApplyOptions,
  ): Promise<ApplyResult> {
    return applyRewrite(
      { kind: 'text', el: this.control, start: domStart, end: domEnd },
      text,
      'replace',
      undefined,
      options,
    );
  }

  protected ownWatching(): number {
    return this.#mirror ? 1 : 0;
  }

  protected cleanUp(): void {
    this.#mirror?.destroy();
    this.#mirror = null;
  }
}
