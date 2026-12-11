import { h, render } from 'preact';
import { browser } from 'wxt/browser';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { CLEAR_SWEEP_MS, HOVER_OPEN_MS, type OptionsSection } from '../shared/constants';
import { type ContentDiagKind, log } from '../shared/log';
import { type LiveIssue, type ResponseOf, pushSchema, sendRequest } from '../shared/messages';
import { clipboardKeys } from '../shared/platform';
import { connectRewrite } from '../shared/rewrite-client';
import type { Adapter } from './adapters/adapter';
import { createAdapterRegistry } from './adapters/registry';
import { hideSpellcheck } from './apply';
import { type ApplySession, createApplySession } from './apply-session';
import { CARD_MESSAGES, type Cards, type HideHandle, createCards } from './cards';
import { BADGE_SIZE } from './ui/Badge';
import { chooseBadgeSpot, fieldHitTest, panelPlacement } from './badge-position';
import { copyText } from './clipboard';
import type { Field } from './fields/eligibility';
import { deepActiveElement } from './fields/detect';
import { otherChecker, otherCheckerNotice } from './fields/other-checker';
import { createFieldWatcher, fieldFor } from './fields/watcher';
import { type Layer, createLayer } from './layer';
import { type LiveField, createLiveField } from './live/field';
import { type BadgeState, type BudgetLimit, badgeState, budgetResetAt } from './live/badge-state';
import { fixAll, fixAllMessage, fixAllTargets } from './live/fix-all';
import { closedGate } from './live/gates';
import {
  type UnderlineOverlay,
  createUnderlineOverlay,
  kindOf,
  visibleUnits,
} from './live/overlay';
import { IssueCache } from './live/plan';
import type { Gate } from './scheduler';
import { createDebugOverlay } from '../debug/overlay';
import { isOrigin } from '../shared/guards';
import { type Scope, extractScope } from './scope';
import { installContentTestHook } from './test-hook';
import { App, type AppState } from './ui/App';
import type { PanelIssues } from './ui/IssueList';
import type { PanelActions, PanelSource } from './ui/RewritePanel';
import css from './ui/styles.css?inline';

/**
 * Nib in one frame of a page (docs/PLAN.md section 3.1). It finds the field
 * you're in, shows the Badge on enabled sites, and opens the Rewrite Panel
 * when you ask. It never makes network requests (PLAN 3.10, rule 2): all
 * work goes through messages to the background.
 */

type Config = ResponseOf<'content.config'>;

export interface ContentOptions {
  /** Nib's own practice page: an extension page that runs this code directly. */
  practice?: boolean;
}

export interface NibContent {
  destroy(): void;
}

const TOAST_MS = 5_000;
/** What the context menu's "Add to Nib's dictionary" did (task 4.3). */
const DICTIONARY_TOAST = {
  added: "Added to Nib's dictionary. Nib won't flag it again.",
  exists: "It's already in Nib's dictionary.",
  full: "Nib's dictionary is full (5,000 entries). Remove some in Options.",
  invalid: 'Select one word or a short phrase (up to 64 characters, one line).',
} as const;
const LIVE_TOAST = {
  on: 'Nib checks as you type on this site.',
  off: 'Nib stopped checking as you type on this site. Rewrites still work.',
} as const;
/** The one-time notice stays longer: it is a few sentences (FLD-20). */
const NOTICE_MS = 12_000;
/** When to look for another checker again after the first focus (FLD-20). */
const OTHER_CHECKER_RECHECK_MS = 1_500;
const BLUR_GRACE_MS = 150;
/** Accepted suggestions are counted in one message this long after the last (task 4.6). */
const ACCEPTED_FLUSH_MS = 1_000;
/** Until the background's settings arrive (PLAN 3.3, step 2). */
const DEFAULT_DEBOUNCE_MS = 800;
/** The Badge's tooltip for a field too long to check while you type (FLD-19). */
const TOO_LONG_NOTE =
  'Live checking is off in this field: it has more than 50,000 characters. Rewriting a selection still works.';

/**
 * The innermost focused frame: it has focus and its active element isn't a
 * child frame. At most one frame in a tab matches, so the hotkey never opens
 * two panels (USR-07). If no frame with Nib matches, the background asks the
 * top frame directly.
 */
function isFocusedFrame(): boolean {
  const active = document.activeElement;
  return (
    document.hasFocus() &&
    !(active instanceof HTMLIFrameElement || active instanceof HTMLFrameElement)
  );
}

export function startContent(ctx: ContentScriptContext, options: ContentOptions = {}): NibContent {
  const life = new AbortController();
  const { signal } = life;
  let config: Config = {
    siteEnabled: Boolean(options.practice),
    showBadge: false,
    paused: false,
    theme: 'auto',
    keyState: 'unknown',
    // Until the background says otherwise, no notice.
    checkerNoticeShown: true,
  };
  let layer: Layer | null = null;
  let state: AppState = { badge: null, panel: null, toast: null };
  let session: {
    scope: Scope;
    restore: () => void;
    observer: MutationObserver | null;
    applier: ApplySession | null;
    /** The field's live checking: its suggestions are listed in the panel (task 3.9). */
    live: LiveField | null;
  } | null = null;
  let panelKey = 0;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  let checkerTimer: ReturnType<typeof setTimeout> | undefined;
  /** The other-checker notice was shown, or its second look is done, in this page. */
  let checkerLooked = false;
  let badgeFrame = 0;
  let destroyed = false;

  function ensureLayer(): Layer {
    if (!layer) {
      // E2E builds keep the shadow root open so Playwright can see the UI.
      layer = createLayer({ css, mode: import.meta.env.MODE === 'e2e' ? 'open' : 'closed' });
      layer.setTheme(config.theme);
    }
    return layer;
  }

  function paint(): void {
    if (destroyed) return;
    if (!layer && !state.badge && !state.panel && !state.toast && !state.card) return;
    render(h(App, { state, onBadge: () => openPanel() }), ensureLayer().mount);
  }

  function set(patch: Partial<AppState>): void {
    state = { ...state, ...patch };
    paint();
  }

  /** "Press Ctrl+V", Applier errors (task 1.8) and the one-time notice (FLD-20). */
  function toast(text: string, ok: boolean, ms = TOAST_MS): void {
    clearTimeout(toastTimer);
    set({ toast: { id: Date.now(), text, ok } });
    toastTimer = setTimeout(() => set({ toast: null }), ms);
  }

  /** Stop everything: the context was invalidated (EXT-02) or the site was turned off (USR-04). */
  function destroy(): void {
    if (destroyed) return;
    closePanel(false);
    cards.close();
    destroyed = true;
    life.abort();
    adapters.destroyAll();
    overlay?.destroy();
    overlay = null;
    debug?.destroy();
    clearTimeout(toastTimer);
    clearTimeout(blurTimer);
    clearTimeout(checkerTimer);
    cancelAnimationFrame(badgeFrame);
    if (layer) {
      render(null, layer.mount);
      layer.destroy();
      layer = null;
    }
    try {
      browser.runtime.onMessage.removeListener(onPush);
    } catch {
      // The extension context is already gone.
    }
  }

  /** True when this copy of Nib can't talk to the background any more (Nib was reloaded or updated). */
  function invalid(): boolean {
    if (ctx.isInvalid) {
      destroy();
      return true;
    }
    return false;
  }

  async function loadConfig(): Promise<void> {
    try {
      config = await sendRequest({ type: 'content.config' });
    } catch {
      invalid();
      return;
    }
    layer?.setTheme(config.theme);
    // A hotkey that injected this script opens the panel before the answer
    // comes: say "Add your key" as soon as it does (LTE-01, CLP-19).
    const keyMissing = config.keyState === 'missing';
    if (state.panel && state.panel.keyMissing !== keyMissing) {
      set({ panel: { ...state.panel, keyMissing } });
    }
    // USR-06: new settings (dictionary, categories, formality) apply to every
    // answer. The background now filters what the cards hid; check again at
    // once, from the background's cache (USR-03).
    hides = hides.filter((entry) => !entry.confirmed);
    issueCache.clear();
    // A new budget may allow checks again; the background says if not (NET-07).
    budgetStopUntil = 0;
    if (config.siteEnabled) {
      if (attachTo(watcher.current())) lookForOtherChecker();
      for (const [adapter, live] of lives) {
        if (config.live?.on) live.request(0);
        else live.clear();
        syncSpellcheck(adapter);
      }
    } else {
      adapters.destroyAll();
      debug?.follow(null);
    }
    debug?.setEnabled(config.siteEnabled && config.debugOverlay === true);
    scheduleBadge();
  }

  // ---------------------------------------------------------------------------
  // Adapters (task 2.8): one per field you use, on enabled sites only
  // ---------------------------------------------------------------------------

  const adapters = createAdapterRegistry({
    mirrorHost: () => ensureLayer().mount,
    // E2E builds record every adapter for the tests; production builds drop this.
    ...(import.meta.env.MODE === 'e2e'
      ? {
          onCreate: installContentTestHook({
            live: (adapter) => lives.get(adapter) ?? null,
            overlay: () => overlay,
          }),
        }
      : {}),
    onRemoved: () => {
      // FLD-21: the site re-created the editor. Focus may already be in the new one.
      const next = attachTo(watcher.current() ?? fieldFor(deepActiveElement()));
      if (!next) debug?.follow(null);
      scheduleBadge();
    },
  });

  // Developer builds only (task 2.12): production builds drop the overlay.
  const debug =
    import.meta.env.MODE !== 'production'
      ? createDebugOverlay({ root: () => ensureLayer().root })
      : null;

  /** Nothing is read on sites you haven't enabled (PLAN 3.10, rule 4). */
  function attachTo(field: Field | null): Adapter | null {
    if (!field || destroyed || !config.siteEnabled) return null;
    const adapter = adapters.attach(field, field.liveCheck === false ? { liveCheck: false } : {});
    debug?.follow(adapter);
    liveFor(adapter);
    syncSpellcheck(adapter);
    return adapter;
  }

  // ---------------------------------------------------------------------------
  // Live checking (Phase 3): one LiveField per adapter, on sites with live checks on
  // ---------------------------------------------------------------------------

  /** Answers by unit key, for this frame. Cleared when settings change (USR-06). */
  const issueCache = new IssueCache();
  const lives = new Map<Adapter, LiveField>();
  /** Underlines of every live field in this document (task 3.6). The layer is made on the first one drawn. */
  let overlay: UnderlineOverlay | null = null;
  function ensureOverlay(): UnderlineOverlay {
    overlay ??= createUnderlineOverlay({
      root: () => ensureLayer().root,
      host: () => layer?.host ?? null,
      onDraw: (drawn) => cards.drawn(drawn),
    });
    return overlay;
  }

  /**
   * Issues the cards hid in this page (Dismiss, Add to dictionary, Turn off
   * this type) before the background knows. Once it confirms the change and
   * new settings arrive, its own filter takes over.
   */
  let hides: { test: (issue: LiveIssue) => boolean; confirmed: boolean }[] = [];
  const isHidden = (issue: LiveIssue) => hides.some((entry) => entry.test(issue));

  function hide(test: (issue: LiveIssue) => boolean): HideHandle {
    const entry = { test, confirmed: false };
    hides.push(entry);
    issueCache.drop(test);
    // USR-03: at once, in every field of the page.
    for (const live of lives.values()) live.refilter();
    return {
      confirm: () => {
        entry.confirmed = true;
      },
    };
  }
  let fieldCount = 0;
  /** Where checks are sent from: an address of its own, else the page that made the frame (FLD-10). */
  const site = isOrigin(location.origin)
    ? location.origin
    : [...(location.ancestorOrigins ?? [])].find(isOrigin);

  /** NET-07: the background said a budget is used up; nothing is sent until then. */
  let budgetStopUntil = 0;
  /** NET-12: which cap that was, so the Badge says "tomorrow" or "the 1st". */
  let budgetLimit: BudgetLimit = 'day';

  /** NET-07, NET-12: a check hit a cap. Ask the background which one, once, then wait for it. */
  function budgetReached(): void {
    const now = Date.now();
    if (budgetStopUntil > now) return;
    budgetLimit = 'day';
    budgetStopUntil = budgetResetAt('day', now);
    void sendRequest({ type: 'budget.status' })
      .then((status) => {
        if (status.state !== 'stop' || budgetStopUntil === 0) return;
        budgetLimit = status.limit;
        budgetStopUntil = budgetResetAt(status.limit, Date.now());
        scheduleBadge();
        refreshPanelIssues();
      })
      .catch(() => invalid());
  }

  function liveGate(): Gate | null {
    const live = config.live;
    return closedGate({
      config: {
        on: live?.on === true,
        paused: config.paused,
        pausedUntil: live?.pausedUntil ?? null,
        keyState: config.keyState,
        needsKey: live?.needsKey ?? true,
        needsNetwork: live?.needsNetwork ?? true,
      },
      visible: document.visibilityState === 'visible',
      online: navigator.onLine,
      budgetStopUntil,
      now: Date.now(),
    });
  }

  /** The adapter's LiveField, made the first time you use the field. Nothing on sites without live checks (PRV-01). */
  function liveFor(adapter: Adapter): LiveField | null {
    const existing = lives.get(adapter);
    if (existing && !existing.destroyed) return existing;
    if (!config.live?.on || adapter.destroyed) return null;
    fieldCount += 1;
    const live = createLiveField({
      adapter,
      fieldKey: `f${fieldCount}`,
      site: site ?? null,
      formality: () => config.live?.formality ?? 'neutral',
      debounceMs: () => config.live?.debounceMs ?? DEFAULT_DEBOUNCE_MS,
      blocked: liveGate,
      cache: issueCache,
      visibleKeys: (units) => visibleUnits(adapter, units),
      onUpdate: onLiveUpdate,
      hidden: isHidden,
      onAccepted: countAccepted,
    });
    lives.set(adapter, live);
    ensureOverlay().add(live);
    adapter.signal.addEventListener(
      'abort',
      () => {
        lives.delete(adapter);
        overlay?.remove(live);
        showSpellcheck(adapter);
      },
      { once: true },
    );
    // Text already in the field is checked too, after the usual pause.
    live.request();
    return live;
  }

  /**
   * Task 4.9: with "Hide browser spellcheck" on, the browser's own red
   * underlines are off in a field while Nib checks it as you type: the
   * site's live switch is on, Nib isn't paused and the field is one Nib
   * checks live. Looked at when you focus a field and when settings change;
   * the field gets its own value back the moment Nib stops (a pause, the
   * site or the option turned off, the field gone, Nib updated).
   */
  const spellchecks = new Map<Adapter, () => void>();
  function hidesSpellcheck(adapter: Adapter): boolean {
    const live = config.live;
    if (!config.siteEnabled || !live?.on || !live.hideSpellcheck || config.paused) return false;
    if (live.pausedUntil !== null && live.pausedUntil > Date.now()) return false;
    return lives.has(adapter) && !adapter.destroyed && adapter.liveCheck().on;
  }
  function syncSpellcheck(adapter: Adapter): void {
    if (!hidesSpellcheck(adapter)) {
      showSpellcheck(adapter);
      return;
    }
    if (spellchecks.has(adapter)) return;
    // The only change Nib makes to an editor outside an edit, through the Applier.
    const restore = hideSpellcheck(adapter.el);
    if (restore) spellchecks.set(adapter, restore);
  }
  function showSpellcheck(adapter: Adapter): void {
    spellchecks.get(adapter)?.();
    spellchecks.delete(adapter);
  }

  /**
   * Accepted suggestions, sent as one count a moment after the last (Fix all
   * accepts several). A number only (task 4.6, PRV-04).
   */
  let acceptedPending = 0;
  let acceptedTimer: ReturnType<typeof setTimeout> | null = null;
  function countAccepted(): void {
    acceptedPending += 1;
    if (acceptedTimer !== null) return;
    acceptedTimer = setTimeout(() => {
      const count = acceptedPending;
      acceptedPending = 0;
      acceptedTimer = null;
      void sendRequest({ type: 'usage.accepted', count }).catch(() => invalid());
    }, ACCEPTED_FLUSH_MS);
  }

  /** A field's issues or status changed: underlines, the Badge and the panel follow. */
  function onLiveUpdate(live: LiveField): void {
    overlay?.schedule();
    const status = live.status();
    if (status.state === 'error' && status.code === 'BUDGET_EXCEEDED') budgetReached();
    // The Badge moves only when its state changes: no layout work while you type.
    if (
      state.badge &&
      watcher.current()?.el === live.adapter.el &&
      JSON.stringify(badgeStateFor(live.adapter.el)) !== JSON.stringify(state.badge.state)
    ) {
      scheduleBadge();
    }
    if (session?.live === live) refreshPanelIssues();
  }

  /** A gate may have opened: the tab is visible again, you are back online (TIM-10, NET-05). */
  const resumeLive = () => {
    for (const live of lives.values()) live.resume();
    scheduleBadge();
  };
  document.addEventListener('visibilitychange', resumeLive, { signal });
  window.addEventListener('online', resumeLive, { signal });
  window.addEventListener('offline', () => scheduleBadge(), { signal });

  function liveOf(el: Element): LiveField | null {
    const adapter = adapters.get(el);
    const live = adapter ? lives.get(adapter) : undefined;
    return live && !live.destroyed ? live : null;
  }

  /** What the Badge says for a field (task 3.9). */
  function badgeStateFor(el: Element): BadgeState {
    const adapter = adapters.get(el);
    const live = liveOf(el);
    return badgeState({
      live: config.live?.on === true && adapter?.liveCheck().on === true,
      status: live?.status() ?? null,
      issues: live?.issues() ?? [],
      gate: liveGate(),
      keyState: config.keyState,
      needsKey: config.live?.needsKey ?? true,
      budgetLimit,
    });
  }

  /** Options, at the section that fixes an error (task 5.5). */
  function openOptions(section?: OptionsSection): void {
    void sendRequest({ type: 'options.open', ...(section ? { section } : {}) }).catch(() =>
      invalid(),
    );
  }

  /** The suggestions listed in the panel, with Fix all (task 3.9). */
  function panelIssues(live: LiveField): PanelIssues {
    live.sync();
    const issues = live.issues();
    const targets = fixAllTargets(issues);
    return {
      state: badgeStateFor(live.adapter.el),
      issues: issues.map((issue) => ({
        id: issue.id,
        original: issue.original,
        fix: issue.replacements[0] ?? '',
        explanation: issue.explanation,
        category: issue.category,
        kind: kindOf(issue.category),
      })),
      fixable: targets.length,
      fixAll: () => void runFixAll(live, targets),
      open: (id) => {
        closePanel(true);
        if (!cards.show(live, id)) toast(CARD_MESSAGES.stale, true);
      },
      openOptions,
    };
  }

  function refreshPanelIssues(): void {
    const panel = state.panel;
    if (!panel || !session?.live) return;
    set({ panel: { ...panel, issues: panelIssues(session.live) } });
  }

  /** TIM-08: from the last to the first, each verified; "Applied 5 of 6". */
  async function runFixAll(live: LiveField, targets: Parameters<typeof fixAll>[1]): Promise<void> {
    closePanel(true);
    const result = await fixAll(live, targets);
    toast(fixAllMessage(result), result.applied === result.total);
    diag('fix-all', { count: result.applied, ok: result.applied === result.total });
  }

  // ---------------------------------------------------------------------------
  // Cards (task 3.8)
  // ---------------------------------------------------------------------------

  const cards: Cards = createCards({
    overlay: () => overlay,
    focusedField: () => {
      const field = watcher.current();
      const adapter = field ? adapters.get(field.el) : undefined;
      return adapter ? (lives.get(adapter) ?? null) : null;
    },
    hoverDelayMs: () => config.live?.hoverDelayMs ?? HOVER_OPEN_MS,
    show: (card) => set({ card }),
    toast: (text, ok) => toast(text, ok),
    hide,
    restorer: restorerFor,
    ports: {
      dismissAdd: async (key) => {
        await sendRequest({ type: 'dismiss.add', key });
      },
      dictionaryAdd: async (word) => (await sendRequest({ type: 'dictionary.add', word })).result,
      categoryOff: async (category) => {
        await sendRequest({ type: 'category.off', category });
      },
    },
    host: () => layer?.host ?? null,
    signal,
  });

  // ---------------------------------------------------------------------------
  // Sent or cleared fields, route changes (task 3.11)
  // ---------------------------------------------------------------------------

  /**
   * TIM-09, SITE-CL-04: a chat app sends on Enter or a click, then clears the
   * box, often from script once its server answers, which fires no event.
   * After such a moment Nib reads the live fields' text again a few times
   * (text only, no layout); a field found empty drops its underlines and
   * cancels its checks (live/field.ts).
   */
  let sweepTimers: ReturnType<typeof setTimeout>[] = [];
  function sweepSoon(): void {
    if (destroyed || lives.size === 0) return;
    for (const timer of sweepTimers) clearTimeout(timer);
    sweepTimers = CLEAR_SWEEP_MS.map((ms) => setTimeout(sweepLive, ms));
  }
  function sweepLive(): void {
    if (destroyed) return;
    for (const live of lives.values()) live.sync();
  }
  const watchSends = { capture: true, passive: true, signal };
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) sweepSoon();
    },
    watchSends,
  );
  document.addEventListener('click', sweepSoon, watchSends);
  document.addEventListener('submit', sweepSoon, watchSends);

  /**
   * TIM-12: the app changed its view without loading a page. Fields of the
   * old view that left the page are already gone with their adapters
   * (FLD-13); fields it only hid lose their live state now, and start
   * afresh when you use them again.
   */
  let routeFrame = 0;
  function onRoute(): void {
    if (destroyed) return;
    cards.close();
    sweepSoon();
    if (routeFrame) return;
    routeFrame = requestAnimationFrame(() => {
      routeFrame = 0;
      for (const [adapter, live] of [...lives]) {
        if (adapter.el.isConnected && adapter.el.getClientRects().length > 0) continue;
        live.destroy();
        lives.delete(adapter);
        overlay?.remove(live);
        showSpellcheck(adapter);
      }
      scheduleBadge();
    });
  }
  const navigation = (window as { navigation?: EventTarget }).navigation;
  navigation?.addEventListener('navigatesuccess', onRoute, { signal });
  window.addEventListener('popstate', onRoute, { signal });
  window.addEventListener('hashchange', onRoute, { signal });
  signal.addEventListener('abort', () => {
    for (const timer of sweepTimers) clearTimeout(timer);
    cancelAnimationFrame(routeFrame);
  });

  // ---------------------------------------------------------------------------
  // Badge (task 1.5)
  // ---------------------------------------------------------------------------

  const watcher = createFieldWatcher({
    signal,
    onFocus: (field) => {
      if (invalid()) return;
      clearTimeout(blurTimer);
      attachTo(field);
      lookForOtherChecker();
      scheduleBadge();
    },
    onBlur: (left) => {
      // Leaving a field checks its pending edits now.
      const adapter = adapters.get(left.el);
      if (adapter) lives.get(adapter)?.flush();
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (!watcher.current()) set({ badge: null });
      }, BLUR_GRACE_MS);
    },
  });

  // ---------------------------------------------------------------------------
  // Another checker on the page (FLD-20, task 2.13)
  // ---------------------------------------------------------------------------

  /**
   * Once, ever: if Grammarly or another checker also works on this page, say
   * so. DOM only (fields/other-checker.ts). Checkers often mark the page a
   * moment after you focus a field, so Nib looks once more a little later.
   */
  function lookForOtherChecker(): void {
    if (checkerLooked || checkerTimer || config.checkerNoticeShown || !config.siteEnabled) return;
    if (noticeOtherChecker()) return;
    checkerTimer = setTimeout(() => {
      checkerLooked = true;
      noticeOtherChecker();
    }, OTHER_CHECKER_RECHECK_MS);
  }

  function noticeOtherChecker(): boolean {
    const found = destroyed || config.checkerNoticeShown ? null : otherChecker();
    if (!found) return false;
    checkerLooked = true;
    toast(otherCheckerNotice(found), true, NOTICE_MS);
    void sendRequest({ type: 'notice.shown', notice: 'other-checker' }).catch(() => undefined);
    return true;
  }

  function badgeAllowed(): boolean {
    // Paused, the Badge stays and says so (task 3.9).
    return config.siteEnabled && config.showBadge && !state.panel;
  }

  /** Reads layout in one animation frame, then writes once (CLAUDE.md performance rule). */
  function scheduleBadge(): void {
    if (destroyed || badgeFrame) return;
    badgeFrame = requestAnimationFrame(() => {
      badgeFrame = 0;
      const field = watcher.current();
      if (!field || !badgeAllowed()) {
        if (state.badge) set({ badge: null });
        return;
      }
      const rect = field.el.getBoundingClientRect();
      const spot = chooseBadgeSpot(
        rect,
        BADGE_SIZE,
        { width: window.innerWidth, height: window.innerHeight },
        fieldHitTest(document, field.el, layer?.host ?? null),
      );
      const live = adapters.get(field.el)?.liveCheck();
      const note = live?.on === false && live.reason === 'too-long' ? TOO_LONG_NOTE : undefined;
      const badge = badgeStateFor(field.el);
      const next = spot
        ? { x: Math.round(spot.x), y: Math.round(spot.y), state: badge, ...(note ? { note } : {}) }
        : null;
      if (
        next?.x !== state.badge?.x ||
        next?.y !== state.badge?.y ||
        next?.note !== state.badge?.note ||
        JSON.stringify(next?.state) !== JSON.stringify(state.badge?.state)
      ) {
        set({ badge: next });
      }
    });
  }

  const relayout = () => {
    if (state.badge) scheduleBadge();
  };
  window.addEventListener('scroll', relayout, { capture: true, passive: true, signal });
  window.addEventListener('resize', relayout, { passive: true, signal });

  // ---------------------------------------------------------------------------
  // Panel (task 1.4)
  // ---------------------------------------------------------------------------

  function sourceOf(scope: Scope): PanelSource {
    return {
      kind: scope.kind,
      text: scope.text,
      rich: scope.rich,
      tooLong: scope.tooLong,
      site: location.protocol.startsWith('http') ? location.origin : null,
    };
  }

  /** Put focus and the selection back where they were (Esc, Close). */
  function restorerFor(el: HTMLElement | null): () => void {
    if (!el) return () => undefined;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
      const { selectionStart, selectionEnd } = el;
      return () => {
        el.focus({ preventScroll: true });
        if (selectionStart !== null && selectionEnd !== null)
          el.setSelectionRange(selectionStart, selectionEnd);
      };
    }
    const selection = document.getSelection();
    const range =
      selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
    return () => {
      el.focus({ preventScroll: true });
      if (range && el.contains(range.startContainer)) {
        const current = document.getSelection();
        current?.removeAllRanges();
        current?.addRange(range);
      }
    };
  }

  /**
   * No field (the Scratchpad): focus goes back to the element that had it,
   * which on a canvas editor Nib doesn't know is its own text box or frame
   * (CLP-18). An element reference only: nothing in it is read.
   */
  function focusBack(previous: Element | null): () => void {
    return () => {
      if (previous instanceof HTMLElement && previous !== document.body && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }

  /** A diagnostics event for the background's log: kinds and counts, never text (APL-10). */
  function diag(
    kind: ContentDiagKind,
    meta: { ok?: boolean; count?: number; chars?: number } = {},
  ): void {
    log.info('diag', { kind, ...meta });
    void sendRequest({ type: 'diag.event', event: 'diag', meta: { kind, ...meta } }).catch(() =>
      invalid(),
    );
  }

  function actionsFor(applier: ApplySession | null, scratchpad: boolean): PanelActions {
    const base: PanelActions = {
      copy: (text) => copyText(text, layer),
      openOptions,
      close: () => closePanel(true),
    };
    if (scratchpad) {
      // CLP-18: as in the clipboard panel, Copy takes you back to paste it.
      return {
        ...base,
        afterCopy: () => {
          closePanel(true);
          toast(`Copied. Press ${clipboardKeys().paste} where you want it.`, true);
        },
      };
    }
    if (!applier) return base;
    return {
      ...base,
      replace: (text, force) => applier.apply('replace', text, force),
      insertBelow: (text, force) => applier.apply('insert', text, force),
      backToOriginal: () => applier.backToOriginal(),
      refresh: () => {
        const scope = applier.refresh();
        if (session) session.scope = scope;
        return sourceOf(scope);
      },
    };
  }

  /** RWR-15: the field went away (compose closed, route change): close and abort. */
  function watchField(field: Field | null): MutationObserver | null {
    if (!field) return null;
    let queued = false;
    const observer = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (session && !field.el.isConnected) closePanel(false);
      });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    return observer;
  }

  function openPanel(): void {
    if (invalid()) return;
    const field = watcher.resolve();
    const scope = extractScope(field);
    const rect = field ? field.el.getBoundingClientRect() : null;
    const place = panelPlacement(rect, { width: window.innerWidth, height: window.innerHeight });
    const applier = createApplySession(scope, {
      copy: (text) => copyText(text, layer),
      toast,
      diag,
    });
    const live = field ? liveOf(field.el) : null;
    session = {
      scope,
      restore: field ? restorerFor(field.el) : focusBack(deepActiveElement()),
      observer: watchField(field),
      applier,
      live,
    };
    panelKey += 1;
    set({
      badge: null,
      panel: {
        key: panelKey,
        source: sourceOf(scope),
        actions: actionsFor(applier, scope.kind === 'scratchpad'),
        connect: connectRewrite,
        variant: 'page',
        keyMissing: config.keyState === 'missing',
        ...(live ? { issues: panelIssues(live) } : {}),
        style: {
          left: `${place.left}px`,
          ...(place.top !== undefined ? { top: `${place.top}px` } : {}),
          ...(place.bottom !== undefined ? { bottom: `${place.bottom}px` } : {}),
          maxHeight: `${place.maxHeight}px`,
        },
      },
    });
    log.debug('command', { kind: 'panel.open', chars: scope.text.length });
  }

  /** Unmounting the panel aborts its request (RWR-03). */
  function closePanel(restoreFocus: boolean): void {
    if (!session) return;
    const { restore, observer } = session;
    observer?.disconnect();
    session = null;
    set({ panel: null });
    if (restoreFocus) restore();
    scheduleBadge();
  }

  function togglePanel(): void {
    // USR-07: the hotkey twice closes the panel; never two panels.
    if (session) closePanel(true);
    else openPanel();
  }

  // SPA navigation closes the panel too (RWR-15).
  window.addEventListener('popstate', () => closePanel(false), { signal });
  window.addEventListener('hashchange', () => closePanel(false), { signal });

  // ---------------------------------------------------------------------------
  // Messages from the background
  // ---------------------------------------------------------------------------

  function onPush(
    message: unknown,
    sender: { id?: string | undefined },
    sendResponse: (response: unknown) => void,
  ): boolean | undefined {
    if (sender.id !== browser.runtime.id) return undefined;
    const parsed = pushSchema.safeParse(message);
    if (!parsed.success) return undefined;
    const push = parsed.data;
    switch (push.type) {
      case 'nib.ping':
        sendResponse({ pong: true });
        return undefined;
      case 'panel.toggle':
        if (push.target === 'focused' && !isFocusedFrame()) return undefined;
        togglePanel();
        sendResponse({ handled: true });
        return undefined;
      case 'site.disabled':
        if (push.origin === location.origin && !options.practice) destroy();
        return undefined;
      case 'config.changed':
        void loadConfig();
        return undefined;
      case 'issue.next':
        // OVL-15: the hotkey goes to the field you are in.
        if (!isFocusedFrame() || !config.siteEnabled) return undefined;
        sendResponse({ handled: cards.next() });
        return undefined;
      case 'dictionary.result':
        // The context menu's "Add to Nib's dictionary" (task 4.3).
        toast(DICTIONARY_TOAST[push.result], push.result === 'added' || push.result === 'exists');
        sendResponse({ handled: true });
        return undefined;
      case 'live.toggled':
        // The `toggle-site` hotkey (task 4.10). Underlines go with config.changed.
        toast(push.on ? LIVE_TOAST.on : LIVE_TOAST.off, true);
        sendResponse({ handled: true });
        return undefined;
      default:
        return undefined;
    }
  }

  browser.runtime.onMessage.addListener(onPush);
  ctx.onInvalidated(destroy);
  void loadConfig();

  return { destroy };
}
