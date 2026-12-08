import { type AnchorQuery, anchor } from '../core/anchor';
import { paragraphs } from '../core/segment';
import type { Adapter, ReplaceResult } from './adapters/adapter';
import type { LiveField, LiveStatus } from './live/field';
import type { UnderlineOverlay } from './live/overlay';
import { perfSamples, resetPerf } from './perf';

/**
 * E2E builds only (`wxt build --mode e2e`), like src/background/test-hook.ts.
 * Puts a small API on the content script's own global (its isolated world,
 * never the page's), which the background's `nibTest.content()` reaches with
 * `scripting.executeScript`. Production builds remove it:
 * scripts/verify-build.mjs checks that no `nibTest` string ships.
 */

type Rect = { left: number; top: number; right: number; bottom: number };

export interface AdapterInfo {
  /** Its index in `history()`: every adapter this frame has made. */
  index: number;
  kind: Adapter['kind'];
  /** The field's `id` attribute, for finding it in a test. */
  id: string;
  quirk: string | null;
  destroyed: boolean;
  watching: number;
}

export interface AdapterText {
  version: number;
  dom: string;
  text: string;
  paragraphs: string[];
  liveCheck: ReturnType<Adapter['liveCheck']>;
}

export interface LiveInfo {
  status: LiveStatus;
  /** The issues on the field's current text, each with the text it covers now. */
  issues: { start: number; end: number; original: string; fix: string; at: string }[];
}

export interface ContentHookOptions {
  /** The adapter's live checking, if it has any (task 3.5). */
  live?: (adapter: Adapter) => LiveField | null;
  /** The document's underlines (task 3.6). */
  overlay?: () => UnderlineOverlay | null;
}

export interface UnderlineInfo {
  /** The underline element's `data-id`. */
  key: string;
  /** The field's `id` attribute. */
  field: string;
  original: string;
  /** The text the issue covers now. */
  at: string;
  category: string;
  box: Rect;
}

/** `applied:<strategy>`, or the status. */
function outcome(result: ReplaceResult): string {
  return result.status === 'applied' ? `applied:${result.edit.strategy}` : result.status;
}

export function installContentTestHook(
  options: ContentHookOptions = {},
): (adapter: Adapter) => void {
  const history: Adapter[] = [];
  const info = (adapter: Adapter, index: number): AdapterInfo => ({
    index,
    kind: adapter.kind,
    id: adapter.el.id,
    quirk: adapter.quirk?.name ?? null,
    destroyed: adapter.destroyed,
    watching: adapter.watching(),
  });
  const at = (index: number): Adapter => {
    const adapter = history[index];
    if (!adapter) throw new Error(`nibTestContent: no adapter ${index}`);
    return adapter;
  };
  const api = {
    history: () => history.map(info),
    /** The newest live adapter for a field that matches this CSS selector. */
    find(selector: string): AdapterInfo | null {
      for (let i = history.length - 1; i >= 0; i -= 1) {
        const adapter = history[i] as Adapter;
        if (!adapter.destroyed && adapter.el.matches(selector)) return info(adapter, i);
      }
      return null;
    },
    text(index: number): AdapterText {
      const adapter = at(index);
      const snapshot = adapter.getText();
      return {
        version: snapshot.version,
        dom: snapshot.dom,
        text: snapshot.text,
        paragraphs: paragraphs(snapshot.text, snapshot.blockBreaks).map((p) => p.text),
        liveCheck: adapter.liveCheck(),
      };
    },
    selection: (index: number) => at(index).getSelection(),
    /** Live checking of the field: its status and issues, synced to the text now. */
    live(index: number): LiveInfo | null {
      const live = options.live?.(at(index));
      if (!live) return null;
      live.sync();
      const { text } = at(index).getText();
      return {
        status: live.status(),
        issues: live.issues().map((issue) => ({
          start: issue.start,
          end: issue.end,
          original: issue.original,
          fix: issue.replacements[0] ?? '',
          at: text.slice(issue.start, issue.end),
        })),
      };
    },
    /** Accept the live issue on `original` (the n-th one), as the card's Accept does. */
    async accept(index: number, original: string, nth = 0, choice = 0): Promise<string> {
      const live = options.live?.(at(index));
      if (!live) return 'no-live';
      live.sync();
      const issue = live.issues().filter((i) => i.original === original)[nth];
      if (!issue) return 'no-issue';
      return outcome(await live.accept(issue.id, choice));
    },
    /** Handler timings in milliseconds (performance tests); `reset` starts over. */
    perf(reset = false): Record<string, number[]> {
      const out = perfSamples();
      if (reset) resetPerf();
      return out;
    },
    /** Live fields still running in this frame, and adapters still watching (memory tests). */
    counters() {
      return {
        live: history.filter((adapter) => options.live?.(adapter)).length,
        watching: history.reduce((sum, adapter) => sum + adapter.watching(), 0),
        adapters: history.filter((adapter) => !adapter.destroyed).length,
        overlay: options.overlay?.()?.size() ?? 0,
      };
    },
    /** What the last overlay frame drew, and how many frames it drew. */
    underlines(): { frames: number; drawn: UnderlineInfo[] } {
      const overlay = options.overlay?.();
      if (!overlay) return { frames: 0, drawn: [] };
      return {
        frames: overlay.frames(),
        drawn: overlay.drawn().map(({ live, issue, box, key }) => ({
          key,
          field: live.adapter.el.id,
          original: issue.original,
          at: live.adapter.getText().text.slice(issue.start, issue.end),
          category: issue.category,
          box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
        })),
      };
    },
    rects(index: number, start: number, end: number): Rect[] {
      return at(index)
        .rangeRects(start, end)
        .map(({ left, top, right, bottom }) => ({ left, top, right, bottom }));
    },
    async replace(index: number, start: number, end: number, text: string, expect?: string) {
      const result = await at(index).replace(
        start,
        end,
        text,
        expect === undefined ? {} : { expect },
      );
      return outcome(result);
    },
    /**
     * A suggestion's whole round trip (task 2.11): read the field, anchor
     * `original` with its context, then replace it through the adapter,
     * which makes the minimal edit and verifies it.
     */
    async fix(index: number, query: AnchorQuery, replacement: string): Promise<string> {
      const adapter = at(index);
      const { text } = adapter.getText();
      const found = anchor(text, query);
      if (!found.ok) return `anchor:${found.reason}`;
      const { start, end } = found.match;
      const expect = text.slice(start, end);
      return outcome(await adapter.replace(start, end, replacement, { expect }));
    },
  };
  Object.assign(globalThis, { nibTestContent: api });
  return (adapter) => history.push(adapter);
}
