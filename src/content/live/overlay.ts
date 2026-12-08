import { isCorrectness } from '../../core/issues';
import type { Category } from '../../shared/settings';
import type { Adapter } from '../adapters/adapter';
import type { LiveField, PlacedIssue } from './field';
import { type Box, anyVisible, intersect, probe, segments, toBox } from './geometry';
import type { PlannedUnit } from './plan';
import { type Kind, type Tone, backgroundTone, colorOf } from './style';

/**
 * The underline overlay of one document (docs/PLAN.md section 3.3, step 8;
 * task 3.6). One container in Nib's Shadow DOM layer holds every underline;
 * nothing is ever put in the page or the editor, and the container takes no
 * clicks (OVL-13).
 *
 * Every redraw happens in one animation frame: first all reads (each field's
 * text, its issues' rects, the clip, the hit tests), then all writes. A redraw
 * is asked for when issues change and whenever the page may have moved:
 * scrolling anywhere (OVL-01), resizing and zoom (OVL-03, OVL-04), the
 * field's ResizeObserver, DOM changes, fonts loading (OVL-06), and the end of
 * a transition or animation, with one more frame after it (OVL-05).
 *
 * Only what you can see is drawn: each line is cut to the field and its
 * scroll containers (OVL-02, OVL-08), and a line covered by a menu, modal or
 * header is hidden (OVL-07). At most MAX_MEASURED issues per field are
 * measured, so a long document costs a bounded amount (OVL-17).
 */

export const MAX_MEASURED = 300;
/** Hit tests per frame, across every field. */
export const MAX_PROBES = 600;
/** The underline's thickness in CSS pixels. */
export const UNDERLINE_HEIGHT = 2;

export interface Drawn {
  live: LiveField;
  issue: PlacedIssue;
  /** The visible part of the issue's text on one line. */
  box: Box;
  key: string;
  /** The field's background: which shade of the colour is drawn (OVL-10). */
  tone: Tone;
}

export interface UnderlineOverlay {
  add(live: LiveField): void;
  remove(live: LiveField): void;
  /** Redraw in the next frame. */
  schedule(): void;
  /** The issue drawn under a point in the last frame (hover and click, task 3.8). */
  issueAt(x: number, y: number): Drawn | null;
  /** What the last frame drew (tests and the next-issue command). */
  drawn(): readonly Drawn[];
  /** Frames drawn so far (tests). */
  frames(): number;
  /** Fields it draws for (memory tests). */
  size(): number;
  destroy(): void;
}

export interface OverlayOptions {
  /** Nib's layer root: the container goes there. */
  root: () => ShadowRoot;
  /** Nib's host element, which hit tests look through. */
  host: () => Element | null;
  /** After each frame is drawn, in the same frame: the card follows its underline (task 3.8). */
  onDraw?: (drawn: readonly Drawn[]) => void;
  win?: Window;
}

/** An issue's identity across the page: the same for each of its lines. */
export function drawnId(drawn: Pick<Drawn, 'live' | 'issue'>): string {
  return `${drawn.live.fieldKey}:${drawn.issue.id}`;
}

/** The kind of underline: its colour (task 3.7). */
export function kindOf(category: Category): Kind {
  if (isCorrectness(category)) return 'correctness';
  return category === 'tone' ? 'tone' : 'clarity';
}

function parentOf(node: Element): Element | null {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/** The inside of an element's borders, as drawn (transforms and zoom included). */
export function clientBox(el: Element): Box {
  const rect = el.getBoundingClientRect();
  if (!(el instanceof HTMLElement) || el.offsetWidth === 0 || el.clientWidth === 0) {
    return toBox(rect);
  }
  const sx = rect.width / el.offsetWidth;
  const sy = el.offsetHeight ? rect.height / el.offsetHeight : sx;
  const left = rect.left + el.clientLeft * sx;
  const top = rect.top + el.clientTop * sy;
  return { left, top, right: left + el.clientWidth * sx, bottom: top + el.clientHeight * sy };
}

/**
 * Where a field's text can be seen: inside the field, its scroll and clip
 * containers and the window (OVL-02, OVL-08). Null when none of it shows.
 */
export function visibleArea(el: Element, win: Window = window): Box | null {
  const doc = el.ownerDocument;
  let area: Box | null = intersect(clientBox(el), {
    left: 0,
    top: 0,
    right: win.innerWidth,
    bottom: win.innerHeight,
  });
  for (let node = parentOf(el); node && area; node = parentOf(node)) {
    if (node === doc.body || node === doc.documentElement) break;
    const style = win.getComputedStyle(node);
    if (style.display === 'contents') continue;
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
      area = intersect(area, clientBox(node));
    }
    // A fixed element isn't clipped by the containers around it.
    if (style.position === 'fixed') break;
  }
  return area;
}

/** Units on screen go first (TIM-06). Reads layout once for the field. */
export function visibleUnits(
  adapter: Adapter,
  units: readonly PlannedUnit[],
  win: Window = window,
): Set<string> {
  const visible = new Set<string>();
  const area = adapter.el.isConnected ? visibleArea(adapter.el, win) : null;
  if (!area || !units.length) return visible;
  const rects = adapter.spanRects(units);
  units.forEach((unit, i) => {
    if (anyVisible(rects[i] ?? [], area)) visible.add(unit.key);
  });
  return visible;
}

/** Is the field on a light or a dark background (OVL-10)? Reads computed styles. */
function fieldTone(el: Element, win: Window): Tone {
  function* backgrounds(): Generator<string> {
    for (let node: Element | null = el; node; node = parentOf(node)) {
      yield win.getComputedStyle(node).backgroundColor;
    }
  }
  const scheme = win.getComputedStyle(el.ownerDocument.documentElement).colorScheme;
  const darkCanvas =
    scheme.includes('dark') &&
    (!scheme.includes('light') || win.matchMedia('(prefers-color-scheme: dark)').matches);
  return backgroundTone(backgrounds(), darkCanvas);
}

/** Is the field's own text at this point, not something covering it (OVL-07)? */
function hitTester(el: Element, host: Element | null, doc: Document) {
  const root = el.getRootNode();
  const from: DocumentOrShadowRoot = root instanceof ShadowRoot ? root : doc;
  return (x: number, y: number): boolean => {
    const top = from.elementsFromPoint(x, y).find((hit) => hit !== host);
    return top !== undefined && (top === el || el.contains(top));
  };
}

export function createUnderlineOverlay(options: OverlayOptions): UnderlineOverlay {
  const win = options.win ?? window;
  const doc = win.document;
  const fields = new Map<LiveField, () => void>();
  const nodes = new Map<string, HTMLElement>();
  let container: HTMLElement | null = null;
  let last: Drawn[] = [];
  let frame = 0;
  let again = false;
  let count = 0;
  let watching: { stop: AbortController; mutations: MutationObserver } | null = null;
  let destroyed = false;

  function schedule(): void {
    if (frame || destroyed) return;
    frame = win.requestAnimationFrame(draw);
  }

  /** A transition or animation ended: lay out now and once more after it (OVL-05). */
  function settle(): void {
    again = true;
    schedule();
  }

  function watchDocument(): void {
    if (watching) return;
    const stop = new AbortController();
    const { signal } = stop;
    const passive = { capture: true, passive: true, signal };
    win.addEventListener('scroll', schedule, passive);
    win.addEventListener('resize', schedule, passive);
    doc.addEventListener('transitionend', settle, passive);
    doc.addEventListener('animationend', settle, passive);
    doc.addEventListener('fullscreenchange', schedule, { signal });
    win.visualViewport?.addEventListener('resize', schedule, { signal });
    win.visualViewport?.addEventListener('scroll', schedule, { signal });
    // Web fonts change text metrics when they arrive (OVL-06).
    doc.fonts.addEventListener('loadingdone', schedule, { signal });
    // Anything that moves the field: content above it, a panel opening, a class change.
    const mutations = new MutationObserver(schedule);
    mutations.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'open'],
    });
    watching = { stop, mutations };
  }

  function unwatchDocument(): void {
    watching?.stop.abort();
    watching?.mutations.disconnect();
    watching = null;
  }

  /** Read phase: everything a frame draws, measured before anything is written. */
  function measure(): Drawn[] {
    const next: Drawn[] = [];
    const host = options.host();
    let probes = 0;
    for (const live of fields.keys()) {
      const el = live.adapter.el;
      // TIM-04: nothing is measured while you compose; its underlines wait.
      if (live.destroyed || !el.isConnected || live.composing()) continue;
      live.sync();
      const issues = live.issues().slice(0, MAX_MEASURED);
      if (!issues.length) continue;
      const area = visibleArea(el, win);
      if (!area) continue;
      const rects = live.adapter.spanRects(issues);
      const hit = hitTester(el, host, doc);
      const tone = fieldTone(el, win);
      issues.forEach((issue, i) => {
        segments(rects[i] ?? [], area).forEach((box, line) => {
          if (probes >= MAX_PROBES) return;
          probes += 1;
          const point = probe(box);
          if (!hit(point.x, point.y)) return;
          next.push({ live, issue, box, tone, key: `${live.fieldKey}:${issue.id}:${line}` });
        });
      });
    }
    return next;
  }

  /** Write phase: one element per visible line of an issue, reused between frames. */
  function write(next: readonly Drawn[]): void {
    if (!next.length && !nodes.size) return;
    if (!container) {
      container = doc.createElement('div');
      container.className = 'nib-underlines';
      container.setAttribute('aria-hidden', 'true');
      options.root().append(container);
    }
    const keep = new Set<string>();
    for (const { issue, box, key, tone } of next) {
      keep.add(key);
      let node = nodes.get(key);
      if (!node) {
        node = doc.createElement('div');
        node.className = 'nib-ul';
        // A hash and offsets, never text: tests match it to the issue.
        node.dataset.id = key;
        container.append(node);
        nodes.set(key, node);
      }
      const kind = kindOf(issue.category);
      node.dataset.kind = kind;
      node.dataset.category = issue.category;
      node.dataset.tone = tone;
      const top = box.bottom - UNDERLINE_HEIGHT;
      node.style.cssText = `left:${box.left}px;top:${top}px;width:${box.right - box.left}px;height:${UNDERLINE_HEIGHT}px;background:${colorOf(kind, tone)}`;
    }
    for (const [key, node] of nodes) {
      if (keep.has(key)) continue;
      node.remove();
      nodes.delete(key);
    }
  }

  function draw(): void {
    frame = 0;
    if (destroyed) return;
    count += 1;
    const next = measure();
    write(next);
    last = next;
    options.onDraw?.(next);
    if (again) {
      again = false;
      schedule();
    }
  }

  function clearAll(): void {
    for (const node of nodes.values()) node.remove();
    nodes.clear();
    last = [];
  }

  return {
    add(live) {
      if (destroyed || fields.has(live)) return;
      fields.set(live, live.adapter.onLayoutChange(schedule));
      watchDocument();
      schedule();
    },
    remove(live) {
      const stop = fields.get(live);
      if (!stop) return;
      stop();
      fields.delete(live);
      if (!fields.size) unwatchDocument();
      schedule();
    },
    schedule,
    issueAt(x, y) {
      return (
        last.find(
          ({ box }) =>
            x >= box.left && x <= box.right && y >= box.top && y <= box.bottom + UNDERLINE_HEIGHT,
        ) ?? null
      );
    },
    drawn: () => last,
    frames: () => count,
    size: () => fields.size,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      for (const stop of fields.values()) stop();
      fields.clear();
      unwatchDocument();
      clearAll();
      container?.remove();
      container = null;
    },
  };
}
