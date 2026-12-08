import { normalizeText } from '../../core/normalize';
import { type ApplyOptions, type ApplyResult, applyRewrite } from '../apply';
import { type Extraction, extract } from '../textmodel/extract';
import { domRange, offsetsFor } from '../textmodel/ranges';
import { type AdapterOptions, BaseAdapter, type Span, type TextSnapshot } from './adapter';

interface RichSnapshot extends TextSnapshot {
  extraction: Extraction;
}

/** Attributes that change what Nib reads (hidden text, islands). */
const WATCHED_ATTRIBUTES = ['hidden', 'aria-hidden', 'contenteditable'];

/**
 * A contenteditable editing host (FLD-05), with site quirks (task 2.9). The
 * DOM text comes from textmodel/extract.ts, with an exact map from each
 * character to its DOM position.
 *
 * Editors such as Draft.js and Slate rebuild their DOM on every change
 * (APL-13), so the extraction is thrown away at the first DOM mutation: a
 * MutationObserver bumps the version, and `getText` also takes any mutation
 * records not delivered yet. A Range is always built from the extraction of
 * the moment, never kept.
 */
export class ContentEditableAdapter extends BaseAdapter {
  readonly kind = 'contenteditable' as const;
  readonly #observer: MutationObserver;

  constructor(el: HTMLElement, options: AdapterOptions) {
    super(el, options);
    this.#observer = new MutationObserver(() => this.changed());
    this.#observer.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: WATCHED_ATTRIBUTES,
    });
  }

  protected sync(): void {
    if (this.#observer.takeRecords().length) this.changed();
  }

  protected read(): Omit<RichSnapshot, 'version'> {
    const extraction = extract(this.el, this.options.quirk?.extract);
    const { text, map } = normalizeText(extraction.text);
    // A block's `\n` is kept as it is, so it maps to exactly one model offset.
    const blockBreaks = extraction.blockBreaks.map((at) => map.toTarget(at, 'start'));
    return { dom: extraction.text, text, map, blockBreaks, extraction };
  }

  override getText(): RichSnapshot {
    return super.getText() as RichSnapshot;
  }

  /** The selection in this field's tree: a shadow root keeps its own (FLD-09). */
  #selection(): Selection | null {
    const root = this.el.getRootNode();
    if (root instanceof ShadowRoot && 'getSelection' in root) {
      return (root as ShadowRoot & { getSelection(): Selection | null }).getSelection();
    }
    return this.el.ownerDocument.getSelection();
  }

  protected selectionIn(snapshot: TextSnapshot): Span | null {
    const selection = this.#selection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (!this.el.contains(range.startContainer) || !this.el.contains(range.endContainer)) {
      return null;
    }
    return offsetsFor((snapshot as RichSnapshot).extraction, snapshot.map, range);
  }

  protected rectsAt(snapshot: TextSnapshot, domStart: number, domEnd: number): DOMRect[] {
    const range = domRange((snapshot as RichSnapshot).extraction, domStart, domEnd);
    return Array.from(range.getClientRects());
  }

  protected applyAt(
    snapshot: TextSnapshot,
    domStart: number,
    domEnd: number,
    text: string,
    options: ApplyOptions,
  ): Promise<ApplyResult> {
    // Found afresh before every attempt (APL-13): an undone attempt may have
    // rebuilt the DOM. If the text itself moved, there's nothing safe to edit.
    const locate = (): Range | null => {
      const now = this.getText();
      return now.dom === snapshot.dom ? domRange(now.extraction, domStart, domEnd) : null;
    };
    const range = locate();
    if (!range) return Promise.resolve({ status: 'unsupported', rollbacks: 0 });
    return applyRewrite({ kind: 'range', host: this.el, range }, text, 'replace', locate, options);
  }

  protected ownWatching(): number {
    return this.destroyed ? 0 : 1;
  }

  protected cleanUp(): void {
    this.#observer.disconnect();
  }
}
