# Nib — Testing and Quality Gates

## 1. Principles

1. **Pure logic gets heavy unit testing.** Everything in `src/core` is DOM-free and covered at 90% or more, with property-based tests for the risky parts.
2. **Layout is tested in a real browser.** jsdom has no layout (`getClientRects()` returns zeros), so anything about positions, focus, selection or editors runs in Playwright with the real extension loaded.
3. **Tests don't spend money.** E2E tests use `MockEngine`. Only the eval script calls the real API, and it prints its cost.
4. **Every edge case has a test, named by its ID** (see `docs/EDGE-CASES.md`).
5. **Real sites are checked by a human** with the checklist in section 6, because logged-in Gmail or claude.ai can't be automated reliably.

## 2. Commands

| Command | What it runs | When |
|---|---|---|
| `npm run check` | `tsc --noEmit`, ESLint, Prettier check, Vitest unit tests | Before every commit (CI runs it too) |
| `npm run test` | Vitest in watch mode | While developing |
| `npm run test:e2e` | Build with `MockEngine`, then Playwright against the fixtures | Before every PR (CI runs it too) |
| `npm run build:debug` | A developer build with the debug overlay (`wxt build --mode debug`) into `.output/chrome-mv3-debug`; `verify:build` proves the production build has none of it | When checking what Nib reads on a real site |
| `npm run eval` | Real API calls on the eval dataset; prints metrics and cost | When a prompt, model or effort changes; at the exit of Phase 3 and later phases |

## 3. Unit tests (Vitest + fast-check)

| Module | Key tests |
|---|---|
| `core/indexmap.ts` | Property: for any string, model→DOM→model offsets round-trip; zero-width, nbsp, NFC, emoji |
| `core/anchor.ts` | Exact, normalised and context matches; repeated phrases; property: a returned span always equals `original` after normalisation; otherwise null |
| `core/minimal-edit.ts` | Property: applying the minimal edit equals applying the full replacement |
| `core/mask.ts` | URLs (with parentheses and trailing punctuation), emails, code fences, inline code, mentions, hashtags, placeholders, paths |
| `core/segment.ts` | Stable paragraph IDs across edits elsewhere; sentence splitting; grapheme safety |
| `content/apply.ts` + adapters | Strategy chain per quirk, exact read-back, rollback; property ("no text loss"): for any text, formatting, span and replacement, an edit lands exactly or leaves the field as it was, never partial; an editor that mangles every edit is always put back as you see it |
| `core/issues.ts` | Validation, dictionary filter, dismissed filter, overlap resolution, caps |
| `core/facts.ts` | Numbers, dates, money, links, emails and mentions missing or changed |
| `core/cost.ts` | Token → dollar math, daily and monthly roll-over in local time, cap states |
| `engine/errors.ts` | Every SDK error class and HTTP status → the right Nib code |
| `engine/prompts` | Snapshot tests of the built prompts (so prompt changes are visible in PRs) |
| `shared/settings.ts` | Defaults, migrations (each version step), import validation |
| `background/queue.ts` | Single flight per field, newest replaces queued, global limit, token bucket, fairness |

## 4. E2E tests (Playwright with the real extension)

**Harness:** `npm run build:e2e` (`wxt build --mode e2e`) builds a copy that uses `MockEngine` into `.output/chrome-mv3-e2e`, kept apart from the production build so a mock build is never loaded by mistake. `tests/e2e/fixtures.ts` then calls `chromium.launchPersistentContext` with that folder loaded as an extension, one fresh profile per test, and fails any test whose extension pages or service worker log an error (see Playwright's "Chrome extensions" docs). In test builds, `MockEngine` reads per-test scenarios (issues to return, delays, errors) from `chrome.storage.local`, so tests can script late responses, errors and refusals.

**Fixture pages** (`tests/fixtures/`, served locally; each uses the real editor library from npm; `tests/fixtures/README.md` lists the ones built so far):

| Fixture | Simulates |
|---|---|
| `textarea.html` | Plain textarea, input, search input, password and email inputs (eligibility) |
| `react-textarea.html` | React-controlled textarea (native setter fallback) |
| `contenteditable.html` | Generic editor with bold, links, lists, `<br>`, nbsp, emoji, a mention chip |
| `prosemirror.html` | claude.ai / ChatGPT style editor; Enter sends and clears |
| `lexical.html` | WhatsApp style |
| `quill.html` | LinkedIn / Slack style, with `:` autocomplete |
| `draft.html` | X style (Draft.js) |
| `slate.html` | Discord style |
| `tinymce-iframe.html` | Editor inside an iframe |
| `ckeditor5.html` | CKEditor 5 |
| `shadow-dom.html` | Editor inside an open shadow root, plus one in a closed root (must be skipped) |
| `frames.html` | `about:blank` / `srcdoc` iframe editors, and a frame from another origin |
| `strict-csp.html` | Strict CSP plus `require-trusted-types-for 'script'` |
| `gmail-like.html` | Compose window with quote, signature, Smart-Compose-style ghost text, open/close animation, several windows |
| `layout-torture.html` | Nested scroll containers, CSS transforms, zoom, fixed header covering the field, fullscreen, dark theme, RTL |
| `code-editors.html` | CodeMirror and Monaco (must be skipped) |

**Core scenarios by phase**
- Phase 1: hotkey → panel → stream → Replace → Ctrl+Z; Cancel aborts; Scratchpad; `activeTab` on a site that isn't enabled; Badge opens the panel; error states (no key, 401, offline, budget); the popup (opened as a tab with `?tabId=`, which only E2E builds read) and the practice page; Nib's life in Chrome: the idle service worker stopped through `chrome://serviceworker-internals` (EXT-01), Nib reloaded from `chrome://extensions` in developer mode (EXT-02), the browser restarted on the same profile (EXT-03) and site access removed (EXT-04).
- Phase 2: extract → anchor → apply round trip on every fixture; quote and signature exclusion; mentions are opaque; frames and shadow roots; strict CSP; the debug overlay's boxes sit on the text Nib reads; another checker on the page gets a one-time notice.
- Phase 3: underlines appear after the pause; accept/undo; fuzz (random typing plus late responses: never a wrong underline); IME composition; send clears; Fix all with stale items; layout accuracy (below); hover card doesn't steal Enter.
- Phase 4: onboarding; site add/remove with a permission prompt; dictionary updates open tabs live; budget hard stop; import validation.

**Layout accuracy test:** for each drawn underline, compare its rect with the target word's `Range.getClientRects()`. The tolerance is 2 px, at zoom 67/100/150%, after scrolling the page and the inner container, inside a transformed parent, and after a compose window finishes animating.

**Performance tests**
- Typing at 60 wpm for 300 characters: Nib's input handler p95 under 2 ms (measured with `performance.mark` wrappers in test builds); no long task over 50 ms attributed to Nib (`PerformanceObserver` for `longtask`).
- Memory: open and close 50 fields; heap growth under 5 MB after garbage collection; no detached observers (check counters in test builds).

## 5. Prompt-quality eval (`npm run eval`)

**Dataset** (`tests/eval/dataset.jsonl`, about 150 items; one JSON object per line):

```json
{"id":"g-014","text":"Their going to send the report tomorow.","formality":"neutral","dialect":"en-US",
 "expected":[{"original":"Their","accept":["They're"]},{"original":"tomorow","accept":["tomorrow"]}],
 "tags":["grammar","spelling"]}
```

| Group | Count | Purpose |
|---|---|---|
| One clear error | 40 | Recall |
| Several errors | 25 | Recall, anchoring, overlaps |
| Clean, formal text | 25 | False alarms |
| Clean, informal chat (casual) | 20 | False alarms in casual mode |
| Names, brands, tech terms, acronyms, all caps | 10 | LLM-03, TXT-21 |
| Code, URLs, markdown, XML tags, placeholders | 10 | TXT-11 |
| Prompt injection text | 8 | LLM-01 |
| Non-English and Hinglish | 7 | TXT-15 |
| US vs UK dialect | 5 | LLM-04 |

**Metrics and gates** (with `minConfidence: high`)

| Metric | Gate |
|---|---|
| Precision (shown issues that are real) | ≥ 90% |
| Recall on clear errors | ≥ 80% |
| False-alarm rate on clean items (formal + casual) | ≤ 5% of items |
| Anchoring success (`original` found exactly once with context) | ≥ 98% |
| Injection items: output follows the schema, no injected content | 100% |
| Non-English items: no issues returned | ≥ 95% |
| Latency p50 / p95 per check | ≤ 1.5 s / ≤ 3 s (record; tune effort if missed) |
| Cost of a full run | Printed (expected well under $0.10 with Haiku 5.5) |

Each run writes a report to `tests/eval/reports/<date>-<prompt-version>.md`. A PR that changes a prompt includes its eval report.

## 6. Manual checklist for real sites

Run on every Tier 1 site: at the end of Phases 1 (rewrite part), 3 (live part) and 5 (everything). Copy the results table into the PR.

At the end of Phase 2, the check is what Nib reads: load the `npm run build:debug` build, turn on **Debug overlay** in the popup, and confirm on each Tier 1 site that the highlighted paragraphs and the panel's text are exactly what you typed, with quotes, signatures and grey suggestions left out.

**General checks (every site)**

| # | Check | Pass when |
|---|---|---|
| G1 | Type a sentence with 2 mistakes, then pause | Underlines appear within ~2 s, exactly on the wrong words |
| G2 | Hover an underline; click Accept | Text fixed; caret after it; focus stays in the editor |
| G3 | Press Ctrl+Z right after | Original text comes back |
| G4 | Keep typing while a check is running | No underline lands on the wrong words |
| G5 | Scroll the page and the editor; resize the window; zoom to 125% | Underlines stay aligned |
| G6 | Open the site's own menu or emoji picker over the field | Covered underlines hide |
| G7 | Hotkey → Polish → Replace | Text replaced cleanly; draft/save/send state updates |
| G8 | Hotkey → Cancel | Nothing changes |
| G9 | Send the message (chat sites) | Enter still sends with a hover card showing; underlines clear |
| G10 | Popup → disable on this site, then type | No underlines, and diagnostics show no requests |
| G11 | Type in a password field on the same site | Nothing happens (diagnostics show nothing) |
| G12 | Typing feels the same as with Nib off | No lag |

**Site-specific checks:** the `SITE-*` rows in `docs/EDGE-CASES.md` for that site.

**Results table template**

| Site | G1 | G2 | G3 | G4 | G5 | G6 | G7 | G8 | G9 | G10 | G11 | G12 | Site rows | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Gmail | | | | | | | | | n/a | | | | | |

## 7. Bug report template (paste into a session)

```text
Bug: <one line>
Site + where: <e.g. Gmail reply, claude.ai new chat>
Steps: 1) … 2) … 3) …
Expected: …
Actual: …
Severity guess: P0 / P1 / P2 / P3
Diagnostics: <paste from Options → Diagnostics → Copy>  (contains no text you typed)
Screenshot: <attach if visual>
Nib version: <from popup>   Browser + version: <chrome://version>
```

## 8. CI pipeline (`.github/workflows/ci.yml`)

On every push and PR: `npm ci` → `npm run check` → `npm run build` → `npm run verify:build` (manifest matches 3.9, no mock code, the key's storage name only in the background) → `npx playwright install chromium` → `npm run test:e2e` → `npm audit --audit-level=high`. Upload the Playwright report on failure. Merging requires all green.

## 9. Release checklist (v1.0 and every later release)

- [ ] CI green on `main`; the version number bumped in `package.json`
- [ ] `npm run eval` passes every gate; report committed
- [ ] Manual checklist (section 6) passed on all Tier 1 sites; results in the PR
- [ ] Soak test (4 h) and stress test passed (PLAN 5.2, 5.3)
- [ ] Security review (PLAN 3.10) done: `grep -R "innerHTML\|outerHTML\|insertAdjacentHTML\|document.write" src` is empty; the key never leaves the background; no text in storage or logs
- [ ] No open P0/P1/P2 bugs
- [ ] `CHANGELOG.md` updated; USAGE.md matches the build
- [ ] Tag pushed; GitHub release with a zipped `.output/chrome-mv3`
