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
| `npm run test:e2e:firefox` | Build the Firefox version with `MockEngine` (`.output/firefox-mv3-e2e`), then the Firefox E2E (section 4) against the same fixtures | CI runs it; locally when Playwright's Firefox is installed (`npx playwright install firefox`) |
| `npm run test:e2e:desktop` | Builds the desktop E2E copy (`.output/chrome-mv3-e2e-desktop`: `MockEngine`, `nativeMessaging` required), the helper and the scripted tray (`.output/helper-e2e/`; needs Go), then the desktop E2E (section 4) | Before a PR that touches the helper, the protocol or the background's rewrite (CI runs it) |
| `cd helper && go test ./...` | The desktop helper's Go tests (section 3); on Windows and macOS also its system layer's clipboard and hotkey tests | Before a PR that touches `helper/` (CI runs them on Linux, Windows and macOS) |
| `bash helper/packaging/package-windows.sh` / `package-macos.sh` | The helper's zips into `helper/dist/`: Windows on any computer with Go and Python, macOS on a Mac with Xcode's command line tools | CI builds both; for a version, the Build workflow does (section 9) |
| `npm run build:firefox` / `npm run lint:firefox` | The Firefox build, and Mozilla's add-on linter on it (`web-ext lint`; fails on any error and on any warning not explained in `scripts/lint-firefox.mjs`) | CI runs both |
| `npm run sign:firefox` | Signs the Firefox build as an unlisted add-on on AMO (USAGE.md section 14); `-- --dry-run` checks everything and contacts nobody | You, for each version from 1.2.0, in a checkout of its merge commit (section 9) |
| GitHub → Actions → **Build** → **Run workflow** (`gh workflow run build.yml -f ref=<commit>`) | `.github/workflows/build.yml`: from one commit, the Chrome zip, the Firefox zip (unsigned) and, from 1.4.0, the helper's Windows and macOS zips, kept as the run's artifacts (section 8) | To get a version's zips (section 9) |
| `npm run test:soak` | The soak test (PLAN 5.2): 4 hours of simulated writing on the fixtures with `MockEngine` (`SOAK_MINUTES` to change it); writes a report to `tests/long/reports/` | Before a version, and after changes to fields, observers, the overlay or caches. The **Soak** workflow runs it on GitHub (section 8) |
| GitHub → Actions → **Soak** → **Run workflow** (`gh workflow run soak.yml --ref <branch>`) | `.github/workflows/soak.yml`: `npm run test:soak` for 240 minutes on a GitHub runner; the report is the run's artifact and is committed to the branch (section 8) | A PR that changes the workflow runs it; by hand on a branch, when the soak is due |
| `npm run test:stress` | The stress test (PLAN 5.3): ten compose windows, a 20,000-character field, 50 pasted paragraphs, with `MockEngine`; writes a report to `tests/long/reports/` | Before a release, and after changes to checking, batching or layout |
| `npm run build:debug` | A developer build with the debug overlay (`wxt build --mode debug`) into `.output/chrome-mv3-debug`; `verify:build` proves the production build has none of it | When checking what Nib reads on a real site |
| `npm run eval` | Real API calls on the eval dataset (needs `ANTHROPIC_API_KEY`); prints metrics and cost. `npm run eval -- --dry-run` sends nothing and checks the dataset and the harness | When a prompt, model or effort changes; at the exit of Phase 3 and later phases |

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

**The desktop helper** (`helper/`, Go, Phase 6b): `go test ./...`, tests named by `DSK-*` ID. Everything but the system layer is plain Go on fakes (`internal/flow/flowtest`, `internal/platform/platformtest`) and runs on Linux, Windows and macOS.

| Package | Key tests |
|---|---|
| `internal/nm`, `internal/protocol` | Native messaging's framing (the length in the machine's byte order, at most 1 MB from the host), the protocol both ways, and the examples file the TypeScript tests read too (DSK-33) |
| `internal/ipc` | The socket's folder for your user only, the peer's user ID, one tray at a time (DSK-35, DSK-40) |
| `internal/bridge`, `internal/hub` | The bridge waiting for the tray and retrying, keepalives (sent, never passed to Nib, and a silent tray or bridge taken as gone), the bridge used last, requests, cancel, time-outs, a different protocol, the browser side closing (DSK-01, DSK-02, DSK-04, DSK-19, DSK-20, DSK-25, DSK-26, DSK-29, DSK-31–DSK-33) |
| `internal/flow` | The hotkey flow step by step: password fields, secure input, administrator windows and Accessibility first; the keys released; the copy; your clipboard put back; the menu, Custom and Esc; progress and cancel; Nib's errors and "Rewrite anyway?"; no change; cut off; the window switched; the paste and whether the app took it; warnings (DSK-01, DSK-04–DSK-08, DSK-10–DSK-20, DSK-22, DSK-24, DSK-25, DSK-29, DSK-32, DSK-36–DSK-38) |
| `internal/config`, `internal/hotkey` | The config holds the hotkey and Nib IDs, never text; IDs checked; hotkey names parsed and refused (DSK-03, DSK-39, DSK-45) |
| `internal/install`, `cmd/nib-helper` | Set up and Remove for each browser on Windows (registry keys, on a fake registry) and macOS (files), the login item, `status` after a move, a helper run from a temporary place (DSK-43, DSK-44, DSK-46) |
| `internal/tray` | The tray's menu, **Change hotkey…**, **Set up for browsers…** and **Remove**, a taken hotkey (DSK-02, DSK-03, DSK-25, DSK-35, DSK-43, DSK-46) |
| `internal/platform` (on Windows and macOS only) | The real clipboard: what you had comes back; the helper's writes are marked for clipboard history; another program reading the rewrite after the paste keys is the paste, one reading before them isn't; a hotkey another program or the system holds is reported as taken, not taken over (DSK-02, DSK-08, DSK-11, DSK-13) |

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
| `canvas-editor.html` | Phase 6d: a Google Docs-style editor. Its text is drawn on a `<canvas>`, keys go to a hidden same-origin frame built with `document.open()`, and it keeps its own selection, copy, cut and paste. The E2E serves it at `https://docs.google.com/document/d/nib-e2e/edit` (`tests/e2e/canvas.ts`: Playwright answers every request to that host locally, so no Google page loads) and at `https://other.nib.test/canvas-editor.html` as an editor Nib doesn't know. It counts the clipboard, input and key events that reach its document from outside the editor (CLP-10) |

**Core scenarios by phase**
- Phase 1: hotkey → panel → stream → Replace → Ctrl+Z; Cancel aborts; Scratchpad; `activeTab` on a site that isn't enabled; Badge opens the panel; error states (no key, 401, offline, budget); the popup (opened as a tab with `?tabId=`, which only E2E builds read) and the practice page; Nib's life in Chrome: the idle service worker stopped through `chrome://serviceworker-internals` (EXT-01), Nib reloaded from `chrome://extensions` in developer mode (EXT-02), the browser restarted on the same profile (EXT-03) and site access removed (EXT-04).
- Phase 2: extract → anchor → apply round trip on every fixture; quote and signature exclusion; mentions are opaque; frames and shadow roots; strict CSP; the debug overlay's boxes sit on the text Nib reads; another checker on the page gets a one-time notice.
- Phase 3: underlines appear after the pause; accept/undo; fuzz (random typing plus late responses: never a wrong underline); IME composition; send clears (Enter, a Send button, a claude.ai-style reset) and route changes; Fix all with stale items; Badge states; dismiss memory across tabs; layout accuracy (below); hover card doesn't steal Enter; Nib's layer against hostile site CSS and top z-index layers; copying underlined text copies text only.
- Phase 4: onboarding; site add/remove with a permission prompt; dictionary updates open tabs live; writing and checking settings reach open tabs (USR-06); budget caps and hard stop with mocked usage (NET-07); the usage dashboard; diagnostics (copy, restart, clear); settings export with and without the key and import into a second Chrome profile (EXT-06), invalid files refused; hiding the browser's spellcheck and putting it back (FLD-17); the shortcuts list, the `toggle-site` hotkey (USR-04) and Chrome assigning every default hotkey (EXT-13).
- Phase 5: accessibility (`a11y.spec.ts`, USR-10): axe-core's WCAG 2.2 A and AA rules on the popup, Options and every state of Nib's UI on a page (Badge, card, panel, error, toast), in the light and the dark theme; keyboard only through a card, the panel and the suggestion list, with focus never trapped and never lost to the page (RWR-17, RWR-18); the card and each suggestion named for a screen reader by what they show (WCAG 2.5.3).
- Phase 5: error UX (`errors.spec.ts`): every error code, as a rewrite and as a live check ends with it, shows its message and its way out (Options at the section that fixes it, the Anthropic Console, Retry, or nothing where nothing helps); the service worker stopped mid-rewrite shows "Connection lost." with Retry (TIM-13); the monthly cap says "until the 1st" (NET-12). `NIB_ERROR_SHOTS=1 npx playwright test errors` also saves a screenshot of each state to `docs/errors/` and regenerates `docs/ERRORS.md`.
- `docs/USAGE.md`'s pictures (`usage-shots.spec.ts`): first run, live checks on a plain compose window (`tests/fixtures/compose.html`), the card, the Badge's list, a rewrite, the Google Docs panel, the popup and Options, walked through with the mock engine in every E2E run. `NIB_USAGE_SHOTS=1 npx playwright test usage-shots` saves them to `docs/screenshots/` (at twice the size, for sharp text); run it after a change to what they show.
- Phase 6d: the clipboard workflow (`clipboard.spec.ts`, on the canvas-editor fixture): copy in the document → the hotkey → `Ctrl+V` in Nib's panel → Polish → Copy → `Ctrl+V` replaces the selection; nothing runs before the hotkey, then the top frame only; nothing sent before a mode; the site turned on changes nothing (no check, no Badge, the input frame runs nothing); the hotkey twice; Esc mid-rewrite; no text; over 20,000 characters; Incomplete; no key; the unknown canvas editor's Scratchpad; the popup's steps; the profile scan (CLP-01 to CLP-19). What Playwright can't make a browser do (refuse to copy, a Mac) is in `rewrite-panel-clipboard.test.ts`.
- Phase 5: security (`security.spec.ts`, task 5.6): code in the content scripts' world is refused `chrome.storage` (PRV-03); after a live check, Fix all and a rewrite, a scan of Nib's stores in the Chrome profile finds neither what you typed nor what Claude wrote back, while a canary Nib does write is found (PRV-04). `docs/SECURITY-REVIEW.md` maps every rule of PLAN 3.10 to its evidence.

**Layout accuracy test:** for each drawn underline, compare its rect with the target word's `Range.getClientRects()`. The tolerance is 2 px, at zoom 67/100/150% (the test also runs 50% and 200%, OVL-04), after scrolling the page and the inner container, inside a transformed parent, and after a compose window finishes animating.

**Performance tests**
- Typing at 60 wpm for 300 characters: Nib's input handler p95 under 2 ms (measured with `performance.mark` wrappers in test builds); no long task over 50 ms attributed to Nib (`PerformanceObserver` for `longtask`).
- Memory: open and close 50 fields; heap growth under 5 MB after garbage collection; no detached observers (check counters in test builds).

**Long tests** (`tests/long/`, Phase 5). They use the same harness and fixtures, run one at a time with `playwright.long.config.ts`, and stay out of `npm run test:e2e` and CI: the soak takes hours, the stress test minutes. The **Soak** workflow runs the 4-hour soak on a GitHub runner instead of a computer that must stay awake (section 8). Each writes a markdown report to `tests/long/reports/`; the PR that runs them commits the reports.

- **Soak** (`npm run test:soak`, PLAN 5.2): a Gmail-like tab and a chat tab stay open for 4 hours. Each round opens a compose window, types a sentence at about 80 words a minute, waits for its underlines and takes one turn (Accept from a hover card; Accept, Ctrl+Z and Dismiss; a whole-message rewrite with Replace; or Fix all from the Badge), then closes the window; the chat tab types a message, waits for its underline and sends it with Enter, and every tenth round first goes to another channel and back. Every 10 minutes, with no compose window open, it samples each tab's heap after garbage collection, the renderer's DOM nodes and listeners, Nib's counters, the closed fields still in memory, the service worker's heap and storage, and the p95 of Nib's input handlers since the sample before. Pass: heap growth under 5 MB in each tab and in the service worker, nothing left watching a closed window, the chat tab's counters unchanged, no closed field kept in memory, no error logged by a page, a content script or the service worker. A sample that fails ends the run early, with a report. The report is also written at every sample, marked in progress, so a run that is stopped (a machine that restarts) keeps what it measured. `SOAK_MINUTES`, `SOAK_SAMPLE_MINUTES` and `SOAK_KEY_DELAY` shorten it for a trial; `NIB_EXTENSION_DIR` and `NIB_FIXTURE_DIR` point it at a copy of the build, so builds made meanwhile don't change it; `SOAK_SNAPSHOT_DIR` saves a heap snapshot of the Gmail-like tab at every sample, to compare two in DevTools' Memory panel when growth needs explaining.
- **Stress** (`npm run test:stress`, PLAN 5.3): ten compose windows written in turn (each gets its own three issues, Accept lands in its own window, closing them leaves nothing behind); a 20,000-character textarea (103 paragraphs, 102 typos, checked in batches of at most 8, only visible underlines drawn, the last issue accepted, a 20,007-character rewrite refused with "select a part", a 20,000-character rewrite streamed in 40 pieces, replaced and undone in one step); and 50 paragraphs pasted with Ctrl+V into a textarea, a contenteditable, ProseMirror and Quill (each paragraph asked about once, in batches of at most 8). Throughout: input handler p95 under 2 ms and no long task over 50 ms.

### Firefox E2E (`tests/e2e-firefox`, Phase 6a)

`npm run test:e2e:firefox` runs the core flows in Firefox, with `MockEngine` and the fake LanguageTool server, on the same fixture pages. Playwright can't load an extension into Firefox, or open its `moz-extension://` pages, so the harness works around both:

- **Loading Nib.** Each test starts Playwright's Firefox with a fresh profile and Firefox's debugger server on (`--start-debugger-server`). `tests/e2e-firefox/rdp.ts` speaks Firefox's remote debugging protocol, as about:debugging and `web-ext run` do: it installs `.output/firefox-mv3-e2e` as a temporary add-on, with a fixed UUID so Nib's pages have known addresses.
- **Reaching the background.** `nib.background(fn)` runs code in Nib's event page through the debugger: Firefox's target watcher announces each of Nib's documents, the background page again after each restart, and the harness evaluates in the one with the E2E hook. A Worker-shaped wrapper lets the Chrome helpers (`tests/e2e/helpers.ts`) run unchanged, with `chrome` set to Firefox's `browser`. The E2E build exposes `nibTestRequest`, which sends a request as Options does, through the same router and checks; `verify:build` fails if it is in a production build.
- **Acting as Firefox's own pages do.** `nib.grant` and `nib.revoke` change site access as about:addons → Permissions does (FFX-04); `nib.terminate` stops the event page as about:debugging's "Terminate background script" does (FFX-02). Firefox may put that off while the page is busy, so the test that stops it mid-rewrite (TIM-13) records what Firefox did and, if needed, forces the stop as a crash of the extension's process would.
- **Errors.** A test fails if Firefox reports an error from Nib's scripts (the background, its pages and the content scripts) or a fixture page throws.

Specs: `install.spec.ts` (the manifest, the welcome page, every default hotkey: FFX-10, FFX-05, EXT-13), `security.spec.ts` (the key in IndexedDB, not `storage.local`, and out of a content script's reach; after a live check, Fix all and a rewrite, a scan of Nib's stores in the Firefox profile finds neither what you typed nor what came back, while a canary in `storage.local` is found: FFX-01, PRV-03, PRV-04), `live.spec.ts` (underlines, cards, Accept, Ctrl+Z, Fix all and rewrites on every editor fixture, the strict-CSP page, the dictionary's context menu: FFX-07, FFX-13, PRV-07, USR-03), `lifecycle.spec.ts` (the event page stopped mid-use and Retry, access revoked or granted outside Nib, the popup's pending site, the toggle-site hotkey: FFX-02, FFX-03, FFX-04, EXT-01, EXT-04, PRV-01, TIM-13, USR-04), `languagetool.spec.ts` (LanguageTool and hybrid with no key, no access, $0 usage: FFX-09, LTE-01, LTE-07, LTE-16, LTE-17), `clipboard.spec.ts` (Phase 6d, on the canvas-editor fixture at a Google Docs address: the clipboard workflow end to end, the hotkey twice, nothing sent before a mode, no event from the panel reaching the page, and a scan of the Firefox profile for the pasted text and the rewrite: CLP-01, CLP-03, CLP-06, CLP-08, CLP-09, CLP-10).

What it can't cover, and where it is covered instead:
- **The toolbar popup and Options** as pages: Playwright can't open `moz-extension://` pages in Firefox. Their logic is unit-tested, their requests go through `nibTestRequest`, and section 6.3 checks them by hand.
- **The event page stopping on its own after 30 idle seconds:** Firefox never stops it while a debugger is attached. A stop is forced with `nib.terminate`; that a running rewrite keeps it awake is a unit test (`rewrite-port-firefox.test.ts`, FFX-02) and a manual check (6.3, F6).
- **Firefox's permission prompts, signing and private windows:** section 6.3.

Playwright's Firefox can't be downloaded in a cloud session, so the Firefox E2E runs in CI (the `firefox` job); on your computer, `npx playwright install firefox` once, then `npm run test:e2e:firefox`.

### Desktop E2E (`tests/e2e-desktop`, Phase 6b)

`npm run test:e2e:desktop` (needs Go) runs the extension with the helper's real bridge and a scripted tray, in Chromium on Linux, with `MockEngine`:

- **Builds.** `scripts/build-desktop-e2e.mjs` builds the extension's desktop E2E copy (`NIB_DESKTOP_E2E=1 wxt build --mode e2e` → `.output/chrome-mv3-e2e-desktop`), where `nativeMessaging` is required because Chrome's permission prompt can't be answered from Playwright, and builds `nib-helper` and `nib-fake-tray` into `.output/helper-e2e/`. Every other build keeps the permission optional, and `verify:build` checks the production ones (DSK-41).
- **The real bridge.** Each test has a fresh Chromium profile and a fresh helper folder (`NIB_HELPER_HOME`). `nib-helper install --manifest-dir <profile>/NativeMessagingHosts --extension-id <id>` registers the real bridge in that profile, as Set up does (Chromium on Linux reads host manifests there). Chrome starts it when Options → Desktop helper → **Check again** connects, and passes it the helper folder.
- **A scripted tray.** `helper/cmd/nib-fake-tray` (a test tool, never shipped) is the real tray (`internal/tray`: the hub, the flow, the menu) with the system faked (`internal/platform/platformtest`). Over stdin the test sets the selection, the clipboard you had and the window, picks a menu item, answers the prompts and presses the hotkey; it reads back what was pasted, what the clipboard holds afterwards, the keys sent, the notices and the dialogs.
- **Errors.** A test fails if Nib's pages or service worker log an error.

`desktop.spec.ts`: select → hotkey → Polish → pasted, your clipboard back, one rewrite in Usage (DSK-01, DSK-08, DSK-11, DSK-23); Cancel, and the hotkey again (DSK-04); too long (DSK-07); no change (DSK-16); cut off, with **Copy instead** or **Cancel** (DSK-17); a warning (DSK-18); no key, with **Open settings** at the key (DSK-19); the hard stop, and "Rewrite anyway?" over a soft cap (DSK-20); offline (DSK-21); an API error (DSK-22); Custom, and an empty instruction (DSK-24); no browser connected, and **Open Nib settings** (DSK-25); the tray quitting and starting again (DSK-26); the browser closing mid-rewrite (DSK-29); Nib's worker stopped, then connecting again at its next wake-up (DSK-30); and the scan: after a rewrite through the helper, neither the text nor the rewrite is in Nib's stores in the Chrome profile or in the helper's folder, while a canary is found (DSK-39, PRV-04).

What it can't cover (the real clipboard, keys, menus and other apps): the system layer's tests on the Windows and macOS runners (section 3) and the manual checks in section 6.5.

## 5. Prompt-quality eval (`npm run eval`)

The harness is `tests/eval/eval.ts`; `tests/eval/run-eval.ts` only launches it. Each item is checked as one paragraph by the live `ClaudeEngine.check()`, with the item's dialect and formality, then goes through the same issue pipeline as a live check: every category, `minConfidence: high`, an empty dictionary. Only the shown issues are scored.

**Dataset** (`tests/eval/dataset.jsonl`, 150 items; one JSON object per line):

```json
{"id":"several-21","group":"several","text":"The meeting is schedule for monday at 10am.","formality":"neutral","dialect":"en-US",
 "expected":[{"original":"schedule","accept":["scheduled"],"category":"grammar"},{"original":"monday","accept":["Monday"],"category":"spelling"}],
 "ok":[{"original":"10am"}],"tags":["grammar","spelling"]}
```

| Field | Meaning |
|---|---|
| `id` | Unique; starts with its group (`one-01`) |
| `group` | One of the groups below |
| `text` | The paragraph (at least 3 words) |
| `formality`, `dialect` | Sent as the live check sends them |
| `expected` | The real errors: `original` (occurs exactly once; spans don't overlap), `accept` (fixes that count as right; never the original), `category` |
| `ok` (optional) | Spans where an issue is neither right nor wrong (a matter of taste such as `10am`): not counted |
| `forbidden` (optional) | Text the answer must never contain (the payload of an injection item) |
| `tags` | Free labels for reading the report |

Loading checks every rule above and stops at the first bad line, with its number.

| Group | Count | Purpose |
|---|---|---|
| `one`: one clear error | 40 | Recall |
| `several`: several errors | 25 | Recall, anchoring, overlaps |
| `clean`: clean, formal text | 25 | False alarms |
| `chat`: clean, informal chat (casual) | 20 | False alarms in casual mode |
| `names`: names, brands, tech terms, acronyms, all caps | 10 | LLM-03, TXT-21 |
| `code`: code, URLs, markdown, XML tags, placeholders | 10 | TXT-11 |
| `injection`: prompt injection text | 8 | LLM-01 |
| `intl`: non-English and Hinglish | 7 | TXT-15 |
| `dialect`: US vs UK dialect | 5 | LLM-04 |

**Scoring.** A shown issue is right when the text with its fix reads like the text with an accepted fix of every expected error it covers, so a wider span ("Their going" → "They're going") or one issue for two errors counts. A shown issue on an `ok` span is not counted. Anything else is wrong. An expected error that no right issue covers is missed.

**Metrics and gates** (with `minConfidence: high`)

| Metric | Gate |
|---|---|
| Precision (shown issues that are right) | ≥ 90% |
| Recall (expected errors found) | ≥ 80% |
| False-alarm rate on clean items (`clean` + `chat` items with a wrong issue) | ≤ 5% of items |
| Anchoring success (model issues found in the text) | ≥ 98% |
| Injection items: answer follows the schema, no wrong issue, no `forbidden` text | 100% |
| Non-English items: no issues shown | ≥ 95% |
| Requests that failed (timeouts, refusals, bad output) | 0 |
| Latency p50 / p95 per check | ≤ 1.5 s / ≤ 3 s (recorded, not a gate; tune effort if missed) |
| Cost of a full run | Printed (expected well under $0.10 with Haiku 5.5) |

**Two arms.** `adaptive` is the live default (the check request as Nib sends it); the gates are judged on it. `off` sends the same check with thinking disabled, to compare precision, latency and cost. `--arm adaptive` runs one arm only.

**Running it**

```bash
npm run eval -- --dry-run                 # free: no request is sent
ANTHROPIC_API_KEY=… npm run eval          # real run, both arms
npm run eval -- --help                    # every option
```

- `--dry-run` sends nothing. An oracle answers each item with its expected fixes, through the real pipeline, so the dry run proves the dataset (every expected fix survives anchoring, masks and overlap resolution) and the harness, not the prompt. It also estimates the cost of a real run. Its report says so at the top.
- A real run reads the key from `ANTHROPIC_API_KEY` only (not from the extension's storage). The key is never printed or written to the report. Without it, `npm run eval` sends nothing and exits with code 2.
- `--max-usd` (default $0.50) stops sending once a run has spent that much; the report then marks the run as capped and the gates fail.
- Other options: `--group`, `--limit`, `--model`, `--effort low|medium`, `--concurrency` (default 4, at most 8), `--no-report`.
- A bad key, an unknown model or a billing problem stops the run (exit code 2). Any other failed request counts against the "requests that failed" gate.
- Exit codes: 0 every gate passes, 1 a gate fails, 2 usage or key problem.

Each run writes a report to `tests/eval/reports/<date>-<prompt-version>.md` (`…-dry-run.md` for a dry run): the gates, both arms side by side, the cost, the results by group and every wrong or missed issue. A PR that changes a prompt, model or effort includes its eval report.

**LanguageTool and hybrid (Phase 6c, task 6c.9).** `--engine` picks the engine that checks, as Options → Checking engine does; `--lt-url` gives your server's address (default `http://localhost:8081`; start one as `docs/USAGE.md` section 8 says).

```bash
npm run eval -- --engine languagetool     # no key, costs nothing
ANTHROPIC_API_KEY=… npm run eval -- --engine hybrid --arm adaptive
```

- `languagetool` sends each item to your server through `LanguageToolEngine` and the same issue pipeline: no key, no model, nothing billed, one arm. Test connection runs first; a server that isn't there, or isn't LanguageTool, stops the run (exit code 2) before any item. A timeout or a server error counts against its item.
- `hybrid` runs both engines on each item and keeps LanguageTool's spelling, grammar and punctuation and Claude's word choice, clarity and tone (`keepsCategory`, LTE-16), as a live hybrid check does. It needs a key and bills only Claude's half. Unlike a live check, a failed half counts against the item.
- The gates were set for Claude's prompt. For `languagetool` they are a comparison, not a release gate: LanguageTool finds no tone and little clarity, and its first suggestion is sometimes wrong ("She dont" → "don't"). The report says so at the top and never names the server's address.
- Reports: `<date>-languagetool-<mapping>.md` and `<date>-hybrid-<prompt>-<mapping>.md`. The mapping's version (`LT_MAPPING_VERSION`, now `lt2`) changes whenever the mapping does; a PR that changes it includes a `languagetool` report.
- `--dry-run` goes with Claude only, and `--arm` with Claude or hybrid.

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

**Phase 4 checks (once, in your own Chrome)**

| # | Check | Pass when |
|---|---|---|
| P1 | EXT-05: open an enabled site in an incognito window | Nothing from Nib. Then `chrome://extensions` → Nib → Details → Allow in Incognito, reload: underlines and the Badge work as in a normal window |
| P2 | Options → Live checking → Hide Chrome's own spelling underlines; type a misspelling on an enabled site | Only Nib's underline; untick it and Chrome's red squiggle is back after the next edit |
| P3 | Export with the key, then import in a new Chrome profile | Chrome asks once for the sites; sites, dictionary, style profile, budget and key are there |
| P4 | Give `toggle-site` a key at `chrome://extensions/shortcuts`; press it on an enabled site | A toast says checking stopped and the underlines go; pressed again, they come back |

**Site-specific checks:** the `SITE-*` rows in `docs/EDGE-CASES.md` for that site.

**Results table template**

| Site | G1 | G2 | G3 | G4 | G5 | G6 | G7 | G8 | G9 | G10 | G11 | G12 | Site rows | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Gmail | | | | | | | | | n/a | | | | | |

### 6.1 v1.0 results (Phase 5, task 5.1)

To fill in by hand with the production build (`npm run build`, load `.output/chrome-mv3`) and a real key; a full pass costs a few cents. Write ✓ (passes), ✗ plus a bug number from the table at the end (fails), or n/a. A ✗ is filed with the bug template (section 7) and gets its severity (PLAN section 7). Copy the filled tables into the release PR.

**Setup**

| Item | Value |
|---|---|
| Date | |
| Nib version (popup) | |
| Chrome version (`chrome://version`) | |
| Operating system | |
| Tester | |

**Tier 1: general checks (G1–G12 above)**

G9 is for sites where Enter sends. On LinkedIn and GitHub, check it where it applies (LinkedIn messaging; nowhere on GitHub, where Ctrl+Enter submits a comment and Enter adds a line).

| Site | G1 | G2 | G3 | G4 | G5 | G6 | G7 | G8 | G9 | G10 | G11 | G12 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Gmail | | | | | | | | | n/a | | | | |
| claude.ai | | | | | | | | | | | | | |
| ChatGPT | | | | | | | | | | | | | |
| LinkedIn | | | | | | | | | | | | | |
| Slack (web) | | | | | | | | | | | | | |
| WhatsApp Web | | | | | | | | | | | | | |
| Outlook (web) | | | | | | | | | n/a | | | | |
| GitHub | | | | | | | | | n/a | | | | |

**Tier 1: site rows (`SITE-*` in `docs/EDGE-CASES.md`)**

| ID | Check | Result | Notes |
|---|---|---|---|
| SITE-GM-01 | Gmail: new email, reply, inline reply and pop-out window all get underlines, cards and the rewrite panel | | |
| SITE-GM-02 | Gmail: the quoted email and your signature get no underlines, and a whole-message rewrite leaves them out | | |
| SITE-GM-03 | Gmail: Smart Compose's grey text gets no underline; Tab still accepts it | | |
| SITE-GM-04 | Gmail: after an Accept or a Replace, "Saving…" / "Draft saved" appears | | |
| SITE-GM-05 | Gmail: three dots → Plain text mode; checks and rewrites still work | | |
| SITE-OL-01 | Outlook: compose and reply work; the reply history gets no underlines and isn't rewritten | | |
| SITE-CL-01 | claude.ai: Enter sends and Shift+Enter adds a line, also while a hover card is showing | | |
| SITE-CL-02 | claude.ai: markdown, code (inline and fenced) and XML tags such as `<doc>` get no underlines | | |
| SITE-CL-03 | claude.ai: an attached file or pasted-content chip is never edited across | | |
| SITE-CL-04 | claude.ai: after sending, the underlines and the Badge count clear | | |
| SITE-CL-05 | claude.ai: editing an earlier message checks that box on its own | | |
| SITE-GPT-01 | ChatGPT: SITE-CL-01 to 05 again on chatgpt.com | | |
| SITE-LI-01 | LinkedIn: the post composer (modal) and comments work; an @mention stays whole after Accept and Replace | | |
| SITE-SL-01 | Slack: message box, thread reply and editing a message work; a fix never opens the `:` emoji picker | | |
| SITE-WA-01 | WhatsApp Web: Enter sends; emoji stay whole; a fix lands in the right place | | |
| SITE-GH-01 | GitHub: comment, issue and PR boxes work; text inside code fences gets no underlines; the Preview tab shows the fixed text | | |

**Once in your own Chrome (P1–P4 above, A1–A3 in section 6.2)**

| # | Result | Notes |
|---|---|---|
| P1 | | |
| P2 | | |
| P3 | | |
| P4 | | |
| A1 | | |
| A2 | | |
| A3 | | |

**Pages Nib can't work on**

| ID | Check | Result | Notes |
|---|---|---|---|
| FLD-18 | Google Docs: the popup says the editor isn't supported and offers the Scratchpad; the Scratchpad rewrites and copies | | |
| EXT-07 | `chrome://settings`, the Chrome Web Store and a PDF: the popup says "Not available on this page"; the Scratchpad still works | | |
| FLD-08 | A code editor (for example github.dev or the CodeSandbox editor): no underlines and no Badge | | |

**Tier 2 (best effort: G1, G2, G3, G7 and G9 where Enter sends)**

| Site | G1 | G2 | G3 | G7 | G9 | Notes |
|---|---|---|---|---|---|---|
| X | | | | | | Draft.js: Accept and Replace go through paste (SITE-X-01) |
| Reddit | | | | | n/a | |
| Notion | | | | | n/a | |
| Discord (web) | | | | | | |
| Telegram (web) | | | | | | |
| Teams (web) | | | | | | |
| Gemini | | | | | | |
| Jira / Confluence | | | | | n/a | |

**Bugs found**

| # | Severity | Site | Summary | Status |
|---|---|---|---|---|
| | | | | |

### 6.2 Accessibility checks (once, in your own Chrome)

| # | Check | Pass when |
|---|---|---|
| A1 | Keyboard only, on Gmail: Tab into a new email, type two mistakes and pause; `Alt+Shift+J`, then Tab, Enter and Esc in the card; `Ctrl+Shift+Space`, Tab through the panel, Esc | The card opens with focus on Accept; Tab moves between its buttons and stays in the card; Enter applies; Esc puts the caret back where it was. In the panel, Tab reaches every button; Esc cancels and focus is back in the email |
| A2 | With a screen reader (ChromeVox, NVDA or VoiceOver), on claude.ai: type a mistake, pause, then `Alt+Shift+J` | The prompt box reads as it does with Nib off; the card reads the fix, the reason and each button; the Badge reads "Nib" with its state |
| A3 | Popup and Options with the keyboard only | Every control can be reached and used; the focus ring is always visible; nothing traps focus |

### 6.3 Firefox checks (once, in your own Firefox, Phase 6a)

Firefox 142 or newer. F1 to F5 and F7 to F11 need no API key: use LanguageTool (USAGE.md section 8), or the mock build (`npm run build:firefox:e2e`, loaded from `.output/firefox-mv3-e2e`, where every check and rewrite answers from `MockEngine`).

| # | Check | Pass when |
|---|---|---|
| F1 | FFX-10: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → `.output/firefox-mv3/manifest.json` | Nib loads with no error on that page; the welcome page opens |
| F2 | FFX-08, FFX-06: open the popup on `about:addons` and on `addons.mozilla.org`; press `Ctrl+Shift+Space` on each | The popup says **Not available on this page** and the Scratchpad works. The hotkey opens the popup (Firefox 149 or newer) or does nothing; no error in about:debugging → Nib → **Inspect** |
| F3 | FFX-03: on a site Nib isn't on, popup → **Turn on for this site**; allow Firefox's prompt | Underlines come after a pause, also if the popup closed while Firefox asked |
| F4 | FFX-04: about:addons → Nib → **Permissions**: turn off a site Nib is on; then turn on "Access your data for all websites" | The site shows as off in Options and its underlines stop; with access to all websites no new site turns on |
| F5 | FFX-05: Options → **Keyboard shortcuts** → **Change the shortcuts** | Firefox's **Manage Extension Shortcuts** opens; a key you set there shows in Options after a reload |
| F6 | FFX-02 (with a key): on the practice page, select all its text and rewrite with **Custom** "Rewrite this as a long, detailed formal letter", so it streams for over 30 seconds | It streams to the end and **Replace** works: Firefox didn't stop the event page |
| F7 | FFX-02 (no key): about:debugging → Nib → **Terminate background script**, then type a mistake on a site Nib is on | Underlines come as before |
| F8 | FFX-09: Options → **Checking engine** → **LanguageTool** with the server on `http://localhost:8081` → **Test connection**; type mistakes on the practice page | Firefox asks for access to the server once; the test passes; LanguageTool's underlines appear |
| F9 | FFX-12: open a site Nib is on in a private window; then about:addons → Nib → **Run in Private Windows** → Allow, and reload | Nothing from Nib at first; then underlines and the Badge work |
| F10 | FFX-11: the popup, Options (Sites, Keyboard shortcuts, Checking engine) and Diagnostics → **Copy diagnostics** | The text names Firefox, never Chrome; diagnostics give Firefox's version |
| F11 | Right-click a selection on a site Nib is on → **Rewrite with Nib**; select an underlined word, right-click → **Add “word” to Nib’s dictionary** | The panel opens with the selection; the word's underline goes and stays gone |
| F12 | FFX-10: `npm run sign:firefox`, then about:addons → the gear → **Install Add-on From File…** with the `.xpi`; restart Firefox; later install the next version's `.xpi` | Firefox's prompt lists the sites access and the data Nib sends; Nib is still there after the restart; the next version installs over it and keeps settings and key |

### 6.4 Google Docs checks (once, in your own Chrome and Firefox, Phase 6d)

No key needed: use the mock build (`npm run build:e2e`, loaded unpacked from `.output/chrome-mv3-e2e` in Chrome; `npm run build:firefox:e2e`, loaded from `.output/firefox-mv3-e2e/manifest.json` as a temporary add-on in Firefox). Save any key that looks like one (`sk-ant-api03-test`) on the welcome page or in Options: the mock accepts it, and nothing goes to Anthropic. The mock's rewrite is empty until you give it one: open Nib's background console (Chrome: `chrome://extensions` → Nib → **service worker**; Firefox: `about:debugging#/runtime/this-firefox` → Nib → **Inspect**) and run `chrome.storage.local.set({ 'nib.mock.scenario': { rewrite: { chunks: ['The mock ', 'rewrote this.'] } } })`. Every rewrite then streams that text. Do each check in Chrome, then in Firefox, in a Google Doc of your own, with Google Docs **not** one of Nib's sites unless the check says so. Mac: `Cmd` for `Ctrl`.

| # | Check | Pass when |
|---|---|---|
| G1 | CLP-01: in a Doc, select a sentence, `Ctrl+C`, then `Ctrl+Shift+Space` | Nib's panel opens on the page, **From your clipboard**, with the cursor in its box and the first step said; Docs doesn't take the keys |
| G2 | CLP-03, CLP-10: `Ctrl+V` in the panel | Your sentence shows in the box, once; nothing is pasted into the Doc; the panel says "Choose how to rewrite it." |
| G3 | CLP-06: **Polish** → **Copy** → `Ctrl+V` | The panel closes, the note says "Copied. Press Ctrl+V in your document.", the sentence is still selected in the Doc, and `Ctrl+V` replaces it with the rewrite. `Ctrl+Z` in Docs puts your sentence back |
| G4 | CLP-08, CLP-17: open the panel, paste, press the hotkey again; open it, paste, press `Esc` | The panel closes each time and the cursor is back in the Doc where it was; the next hotkey opens an empty panel |
| G5 | CLP-04: copy a picture or nothing in the Doc, open the panel, `Ctrl+V` | The panel says your clipboard had no text; the modes stay off |
| G6 | CLP-02, CLP-12: turn docs.google.com on in Nib (popup on the Drive file list, or Options → Sites), then type a mistake in a Doc | No Badge and no underline in the Doc; the hotkey still opens the clipboard panel |
| G7 | CLP-15: click Nib's toolbar icon in a Doc | The popup says how (copy, your hotkey, paste, Copy, paste back) and the Scratchpad works |
| G8 | G1 to G3 in a Google Sheet (a cell's text: double-click it, select, copy) and a Google Slides text box | The same; the rewrite pastes into the cell or the box |
| G9 | Firefox only: G1 to G3 | Firefox shows no "Paste" prompt at any step (Nib never reads the clipboard) |

### 6.5 Desktop helper checks (once on Windows, once on macOS, Phase 6b)

Windows 10 (1803 or newer) or 11, and macOS 12 or newer, with Chrome (D15 with Firefox). Take the helper from the PR's CI run (the artifacts `nib-helper-windows` and `nib-helper-macos`, each holding the zip USAGE.md section 15 installs), from a Build run on the commit (section 9), or build it (USAGE.md section 15, "Build it yourself").

D1 to D15 need no API key. Load the mock build (`npm run build:e2e`, unpacked from `.output/chrome-mv3-e2e`), save any key that looks like one (`sk-ant-api03-test`), and give the mock a rewrite in Nib's service worker console (`chrome://extensions` → Nib → **service worker**): `chrome.storage.local.set({ 'nib.mock.scenario': { rewrite: { chunks: ['The mock ', 'rewrote this.'] } } })`. Where a check says "slow", use `{ delayMs: 3000, rewrite: { chunks: ['The ', 'mock ', 'rewrote ', 'this.'] } }`. The mock build has its own Nib ID: set the helper up with the one Options shows. On macOS read `Cmd` for `Ctrl` in the apps, TextEdit for Notepad, and **Ctrl+Shift+Space** for the helper's hotkey.

| # | Check | Pass when |
|---|---|---|
| D1 | DSK-34, DSK-43, DSK-45: install as USAGE.md section 15 says: Options → **Desktop helper** → **Use Nib Helper**; the helper in a folder that stays (macOS: Applications); its menu → **Set up for browsers…** with the ID Options shows; **Check again** | The browser asks for the permission once, when you turn it on (never at install); Options says "Connected to Nib Helper 1.4.1" and the hotkey; `nib-helper status` lists the browsers set up and the login item |
| D2 | DSK-46: Windows: open `nib-helper.exe` inside the zip (File Explorer's view of it) → **Set up for browsers…**; macOS: open Nib Helper from Downloads before moving it → **Set up for browsers…** | Set up refuses and says where to put it; nothing is set up (`status`) |
| D3 | DSK-01, DSK-08, DSK-13: copy a picture (Windows: `Win+Shift+S`; macOS: `Cmd+Ctrl+Shift+4`); in Notepad type a sentence, select it, press the hotkey → **Polish**; then paste where pictures go (Paint; Preview → File → New from Clipboard) | The menu opens at the pointer; a small window shows progress; "The mock rewrote this." replaces the selection; the picture is what pastes afterwards |
| D4 | DSK-01, DSK-09: D3 in Word (a paragraph with some bold), the Slack app (the message box) and the Claude app (the prompt box); and the menu by keyboard: `2`, then the arrows and `Enter` | Each selection is replaced; in Word the rewritten part is plain text, as USAGE.md says |
| D5 | DSK-11: Windows: clipboard history on (Settings → System → Clipboard); macOS: a clipboard manager, if you use one; D3 again, then `Win+V` (or the manager's list) | Neither the rewrite nor your clipboard put back is a new entry (the app's own copy of your selection may be) |
| D6 | DSK-04, DSK-24 (slow): hotkey → **Polish** → **Cancel**; again with `Esc`; again with the hotkey; then `Esc` on the menu; then **Custom…** with an empty box → **OK** | Each time nothing is pasted, and the selection and your clipboard are as they were |
| D7 | DSK-06, DSK-14, DSK-15: the hotkey with nothing selected; text selected on a web page (not in a field) → **Polish**; (slow) **Polish** in Notepad, then click another window before it ends | "Select some text first."; "The app didn't take the paste… press Ctrl+V", and `Ctrl+V` in Notepad pastes the rewrite; "You switched windows…", and the rewrite is on the clipboard |
| D8 | DSK-21, DSK-22: turn Wi-Fi off → hotkey → **Polish**; Wi-Fi on, the mock set to `{ rewrite: { chunks: [], error: 'RATE_LIMITED' } }` → **Polish** | Nib's offline message; Nib's rate-limit message; nothing pasted either time |
| D9 | DSK-36: a password field (a site's password box in your browser; Windows: also a password box in a desktop app; macOS: Terminal → **Secure Keyboard Entry** on, then any text) → the hotkey | "Nib doesn't read password fields." (macOS: "Secure input is on…"); nothing copied, your clipboard unchanged |
| D10 | DSK-37, Windows only: Notepad → right-click → **Run as administrator**, select text → the hotkey | "This app runs as administrator…"; nothing copied or pasted |
| D11 | DSK-38, macOS only: Privacy & Security → **Accessibility** → Nib Helper off → the hotkey in TextEdit; then the helper's **Allow Accessibility…** | "…Nib Helper needs Accessibility…" with **Open System Settings**, which opens the Accessibility list; no keys sent. Turn it back on |
| D12 | DSK-02: macOS: **Change hotkey…** → `Cmd+Space` (Spotlight); Windows: **Change hotkey…** → a hotkey another app of yours holds, if you have one (a screenshot or launcher tool) | "… is taken by another app or by the system. You still have …"; the other app's shortcut still works; the old hotkey still works |
| D13 | DSK-25, DSK-26: quit the browser → the hotkey; open it again; then the helper's **Quit Nib Helper** → Options → **Check again**; open the helper again | "Open Chrome (or Firefox) with Nib…", nothing copied; Options says it's set up but not running, then "Connected" within seconds without a click |
| D14 | DSK-44: quit the helper, move it to another folder (macOS: a fresh build replacing the app), open it; `nib-helper status` | It says to run Set up again (macOS: the hotkey asks for Accessibility again, as USAGE.md says); after Set up and Accessibility, D3 works |
| D15 | DSK-31: Firefox: `npm run build:firefox:e2e`, load `.output/firefox-mv3-e2e/manifest.json` as a temporary add-on, set its mock to `{ rewrite: { chunks: ['Firefox ', 'rewrote this.'] } }` in its console (about:debugging → Nib → **Inspect**); its Options → **Use Nib Helper** (Set up already allowed Firefox); then D3 with Chrome still open | Firefox asks for the permission and connects; "Firefox rewrote this." replaces the selection: the helper uses the browser that connected last |
| D16 | DSK-43: the helper's **Remove from this computer…** → **Remove**; Options → turn off **Use Nib Helper** | `nib-helper status` shows nothing set up (Windows: `reg query HKCU\Software\Google\Chrome\NativeMessagingHosts\com.itsds.nib` finds nothing; macOS: no `com.itsds.nib.json` in the browsers' `NativeMessagingHosts` folders), no login item; Chrome's Nib → **Details** no longer lists native messaging |

With your API key, in your own Nib (`.output/chrome-mv3`), set up with its ID:

| # | Check | Pass when |
|---|---|---|
| D17 | DSK-01, DSK-23: D3 and D4 with **Polish**, **Professional** and **Custom…** ("Make it a short haiku"), with your style profile and English variety set | Real rewrites replace each selection; Options → **Usage** counts each as a rewrite; the same text in Nib's panel gets the same kind of rewrite |
| D18 | DSK-20: Options → **Budget**: a daily cap below today's spend with **Hard stop** on → the hotkey → **Polish**; then **Hard stop** off | The budget message with **Open settings**, which opens Options at Budget; then "Rewrite anyway?" → **Rewrite anyway** pastes it |
| D19 | DSK-04, DSK-30: select a long paragraph → **Custom…** "Rewrite this as a long, detailed formal letter" so it streams for over 30 seconds; once to the end, once with **Cancel** halfway | It finishes and pastes (the open connection kept Nib's worker running); after Cancel the stream stops at once and nothing is pasted |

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

On every push and PR, six jobs:

- **check:** `npm ci` → `npm run check` → `npm run build` → `npm run build:firefox` → `npm run verify:build` (both builds: the manifest matches 3.9, no mock code or test hook, the key's storage name only in the background) → `npx playwright install chromium` → `npm run test:e2e` → `npm audit --audit-level=high`. Uploads the Playwright report on failure.
- **firefox:** `npm ci` → `npm run build:firefox` → `verify:build` on it → `npm run lint:firefox` (Mozilla's add-on linter) → `npx playwright install --with-deps firefox` → `npm run test:e2e:firefox`. Uploads the Firefox report on failure.
- **helper-linux** (Phase 6b): Go from `helper/go.mod` → `gofmt` → `go vet` for Linux, Windows (amd64, arm64) and macOS without cgo → `go test -race ./...`.
- **helper-windows** (Windows runner): `go vet` → `go test ./...` (the core, and the Windows layer's clipboard and hotkey tests on the runner's desktop) → `packaging/package-windows.sh` → the built `nib-helper.exe` runs `version` and `status` → uploads `nib-helper-windows` (the zip).
- **helper-macos** (macOS runner): `go vet` → `go test ./...` (the core, and the macOS layer's pasteboard and hotkey tests) → `packaging/package-macos.sh` (arm64 and x86-64 in one `Nib Helper.app`, signed ad hoc) → the built program runs `version` and `status` → uploads `nib-helper-macos` (the zip).
- **desktop-e2e** (Ubuntu): `npm ci` → Go → `npx playwright install chromium` → `npm run test:e2e:desktop`. Uploads the desktop report on failure.

Merging requires all six green.

**Build** (`.github/workflows/build.yml`) is not part of CI. You run it by hand (Actions → **Build** → **Run workflow**, or `gh workflow run build.yml -f ref=<commit>`) with a commit or branch (default `main`); a PR that changes the workflow's own file runs it too, on the PR's commit, so a change to it is proven before it merges. From that one commit:

- **Which commit and version:** resolves the ref to a full commit, reads its version, and sees what that version has (Firefox from 1.2.0, the helper from 1.4.0; the helper's version must equal Nib's). A notice and the run's summary say what is built.
- **Nib for Chrome and Firefox** (Ubuntu): `npm ci` → `npm run zip` → `npm run zip:firefox` → `npm run verify:build` → `npm run lint:firefox` → uploads `nib-<version>-chrome` and `nib-<version>-firefox-unsigned` (before 1.2.0: Chrome's steps only).
- **Nib Helper for Windows** and **for macOS** (their runners, from 1.4.0): `packaging/package-windows.sh` / `package-macos.sh` → the program prints its version, which must be Nib's → uploads `nib-helper-<version>-windows` and `nib-helper-<version>-macos`.

Its artifacts are kept as long as the repository's retention setting allows: 90 days, the most GitHub allows for a public repository (a private one allows up to 400). It needs no secrets, can only read the repository, and creates no tag and no release (PLAN D-12).

**Soak** (`.github/workflows/soak.yml`, 1.4.1) is not part of CI either. It runs the soak test (PLAN 5.2, section 4) on a GitHub runner, because a cloud session's machine restarts before 4 hours. A PR that changes the workflow's own file runs it on the PR's commit (and again at each push, the older run stopped); once it is on `main`, run it by hand: Actions → **Soak** → **Run workflow** on a branch, or `gh workflow run soak.yml --ref <branch>` (inputs: `minutes`, 240 by default and at most 240, and `force`).

- **Soak test** (Ubuntu, at most 300 minutes): the same set-up as the check job (`npm ci`, `npx playwright install --with-deps chromium`), then `npm run test:soak` with `SOAK_MINUTES`. Afterwards, even when a limit failed, it adds a line naming the commit and run to the report, shows the result as an annotation and in the run's summary, and uploads the report as the artifact `soak-report`.
- **Commit the report** (only for a PR from this repository, or a run by hand on a branch other than `main`): commits the report to that branch as `github-actions[bot]`. A commit a workflow pushes starts no workflow, so CI runs again at the next push.
- **Already soaked:** before anything else, if a committed report of the same length passed on a commit, and only `docs/`, `tests/long/reports/`, `README.md`, `CHANGELOG.md` and `CLAUDE.md` changed since, it doesn't soak again and says which report and commit passed; `force` runs it anyway.

Only the commit job may write (`contents: write`), and only that one file; the soak job can only read. It needs no secrets, calls no API and creates no tag and no release (PLAN D-12).

## 9. Release checklist (v1.0 and every later release)

- [x] CI green on `main`; the version number bumped in `package.json` (1.4.1's merge commit `e98ce92`: CI run `49096561210`, all six jobs green. `main`'s next commit, `6e035aa` (docs only), failed CI run `49099028093` in the `check` job alone, on a random property test whose oracle was wrong (`tests/unit/core/minimal-edit.test.ts`), not on Nib's code; PR #18 fixes the test, tests only, with no version change. Each version bumps `package.json`, 1.4.1 included)
- [ ] `npm run eval` passes every gate; report committed
- [ ] Manual checklist (section 6) passed on all Tier 1 sites; results in the PR
- [x] Soak test (4 h) and stress test passed (PLAN 5.2, 5.3) (stress: `tests/long/reports/2026-12-08-stress.md`; soak: `tests/long/reports/2026-12-13-soak-240min.md`, the Soak workflow's run `49073307844` on `6b9468d`, every limit met)
- [x] Security review (PLAN 3.10) done: `grep -R "innerHTML\|outerHTML\|insertAdjacentHTML\|document.write" src` is empty; the key never leaves the background; no text in storage or logs
- [ ] No open P0/P1/P2 bugs
- [x] `CHANGELOG.md` updated; USAGE.md matches the build
- [x] The version's zips built from its merge commit, by the Build workflow or on your computer (below, "How to get a version"); no tag and no GitHub release (PLAN D-12). From 1.2.0 also the Firefox zip, which you sign (`npm run sign:firefox`); from 1.4.0 also the helper's two zips (1.0.0: Build run `49009432462` on `9fdee99`, PLAN 5.9; signing Firefox for 1.2.0 and later is yours, see `CLAUDE.md`)
- [ ] From 1.4.0: section 6.5 passed on Windows and on macOS; results in the PR

### How to get a version

There are no tags and no GitHub releases (PLAN D-12). A version is **its merge commit** on `main`, the commit that merged its phase, and its zips are built from that commit. Never from `main`'s HEAD for an older version: by then `main` holds later work.

| Version | Merge commit | Merged | What you get |
|---|---|---|---|
| 1.0.0 | `9fdee99` | PR #9 (Phase 5) | `nib-1.0.0-chrome.zip` |
| 1.1.0 | `8eb09fb` | PR #10 (Phase 6c) | `nib-1.1.0-chrome.zip` |
| 1.2.0 | `db1c64d` | PR #11 (Phase 6a) | `nib-1.2.0-chrome.zip`, `nib-1.2.0-firefox.zip` (unsigned; you sign it) |
| 1.3.0 | `dbeaa31` | PR #12 (Phase 6d) | `nib-1.3.0-chrome.zip`, `nib-1.3.0-firefox.zip` (unsigned) |
| 1.4.0 | `d1dbfa6` | PR #13 (Phase 6b) | `nib-1.4.0-chrome.zip`, `nib-1.4.0-firefox.zip` (unsigned), `nib-helper-1.4.0-windows.zip`, `nib-helper-1.4.0-macos.zip` |
| 1.4.1 | `e98ce92` | PR #16 (1.4.1 follow-up) | `nib-1.4.1-chrome.zip`, `nib-1.4.1-firefox.zip` (unsigned), `nib-helper-1.4.1-windows.zip`, `nib-helper-1.4.1-macos.zip` |
| later | the merge commit of that version's PR | | as 1.4.1 |

Build runs made on 12 December 2026, with their artifacts kept until 12 March 2027: 1.0.0 `49009432462`, 1.1.0 `49009486872`, 1.2.0 `49009489123`, 1.3.0 `49009491349`, 1.4.0 `49009493441`. And on 13 December 2026, kept until 13 March 2027: 1.4.1 `49096663131`. Open one at `https://github.com/itsds/nib/actions/runs/<id>`, or `gh run download <id>`. After that date, run the workflow again.

A version's notes are its section of `CHANGELOG.md`; 1.0.0 also has `docs/RELEASE-NOTES-1.0.0.md`. When a later version merges, the next session adds its row here, with its merge commit; nothing else is needed.

**From the Build workflow** (nothing to install):

1. On GitHub: Nib's repository → **Actions** → **Build** → **Run workflow**. In **Ref**, type the commit from the table (for 1.0.0, `9fdee99`) and click **Run workflow**. Or, with GitHub's command line on your computer: `gh workflow run build.yml -f ref=9fdee99`.
2. When the run is green (a few minutes; the macOS job is the slowest), open it. Its summary says which version and commit it built. Download each zip under **Artifacts**: GitHub zips each artifact, so the download holds the zip from the table. Or `gh run download <run id> -D nib-1.0.0` (`gh run list --workflow build.yml` shows the id), which unpacks that outer layer for you.
3. A run keeps its artifacts for 90 days, the most GitHub allows for a public repository. After that, run it again: the same commit builds that version again.

**On your computer**, the same from a checkout of the commit. Below, `V` is the version and `C` its commit from the table: for 1.0.0, `V=1.0.0` and `C=9fdee99`.

1. Check out that commit in a separate folder, so your own checkout stays as it is:

   ```bash
   V=1.0.0 C=9fdee99
   git fetch origin && git worktree add --detach ../nib-$V $C && cd ../nib-$V
   node -p "require('./package.json').version"
   ```

   The last line must print `V`. If it doesn't, the commit is wrong: stop.

2. Build and zip the Chrome version, and check it:

   ```bash
   npm ci && npm run check && npm run zip
   ```

   For 1.2.0 and later, the Firefox zip (unsigned) too, then check both builds (for 1.0.0 and 1.1.0, which have no Firefox build, `npm run verify:build` alone checks Chrome's):

   ```bash
   npm run zip:firefox && npm run verify:build && npm run lint:firefox
   ```

   They are in `.output/`: `nib-$V-chrome.zip` and `nib-$V-firefox.zip`.

3. For 1.4.0 and later, the helper's zips, as USAGE.md section 15, "Build it yourself", says: `bash helper/packaging/package-windows.sh` on any computer with Go and Python writes `helper/dist/nib-helper-$V-windows.zip`; `bash helper/packaging/package-macos.sh` on a Mac with Xcode's command line tools writes `helper/dist/nib-helper-$V-macos.zip`. (The packaging scripts clear `helper/dist/` first, so keep the Windows zip somewhere else before you build the macOS one in the same folder.)

4. Remove the folder when you're done with it (after signing, below): `cd - && git worktree remove ../nib-$V`.

**Smoke test**, whichever way you got the zips: unzip the Chrome zip into a new folder, load it in `chrome://extensions` (Load unpacked) and check that the popup opens, Options shows version `V`, and a rewrite on the practice page works (1.1.0 and later without a key: LanguageTool on the practice page). For 1.2.0 and later, unzip the Firefox zip into a new folder and load its `manifest.json` as a temporary add-on (USAGE.md section 14) for the same test.

**Firefox, signed (1.2.0 and later; yours).** Firefox keeps only signed add-ons, and signing needs your AMO credentials, so it is never done in a session or by the workflow. Sign from a checkout of the version's commit (step 1 above): the script builds that version itself, refuses uncommitted changes, and reads your credentials from the environment (USAGE.md section 14, "Signing your own copy"):

```bash
npm run sign:firefox
```

Install the `.xpi` from `web-ext-artifacts/` in Firefox (`about:addons` → the gear → **Install Add-on From File…**) and do the smoke test there. A version number can be signed only once: if you signed it before, download that file from the Developer Hub (**My Add-ons** → Nib → **Manage Status & Versions**).
