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
| `npm run test:soak` | The soak test (PLAN 5.2): 4 hours of simulated writing on the fixtures with `MockEngine` (`SOAK_MINUTES` to change it); writes a report to `tests/long/reports/` | Before a release, and after changes to fields, observers, the overlay or caches |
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
- Phase 3: underlines appear after the pause; accept/undo; fuzz (random typing plus late responses: never a wrong underline); IME composition; send clears (Enter, a Send button, a claude.ai-style reset) and route changes; Fix all with stale items; Badge states; dismiss memory across tabs; layout accuracy (below); hover card doesn't steal Enter; Nib's layer against hostile site CSS and top z-index layers; copying underlined text copies text only.
- Phase 4: onboarding; site add/remove with a permission prompt; dictionary updates open tabs live; writing and checking settings reach open tabs (USR-06); budget caps and hard stop with mocked usage (NET-07); the usage dashboard; diagnostics (copy, restart, clear); settings export with and without the key and import into a second Chrome profile (EXT-06), invalid files refused; hiding the browser's spellcheck and putting it back (FLD-17); the shortcuts list, the `toggle-site` hotkey (USR-04) and Chrome assigning every default hotkey (EXT-13).
- Phase 5: accessibility (`a11y.spec.ts`, USR-10): axe-core's WCAG 2.2 A and AA rules on the popup, Options and every state of Nib's UI on a page (Badge, card, panel, error, toast), in the light and the dark theme; keyboard only through a card, the panel and the suggestion list, with focus never trapped and never lost to the page (RWR-17, RWR-18); the card and each suggestion named for a screen reader by what they show (WCAG 2.5.3).
- Phase 5: error UX (`errors.spec.ts`): every error code, as a rewrite and as a live check ends with it, shows its message and its way out (Options at the section that fixes it, the Anthropic Console, Retry, or nothing where nothing helps); the service worker stopped mid-rewrite shows "Connection lost." with Retry (TIM-13); the monthly cap says "until the 1st" (NET-12). `NIB_ERROR_SHOTS=1 npx playwright test errors` also saves a screenshot of each state to `docs/errors/` and regenerates `docs/ERRORS.md`.
- Phase 5: security (`security.spec.ts`, task 5.6): code in the content scripts' world is refused `chrome.storage` (PRV-03); after a live check, Fix all and a rewrite, a scan of Nib's stores in the Chrome profile finds neither what you typed nor what Claude wrote back, while a canary Nib does write is found (PRV-04). `docs/SECURITY-REVIEW.md` maps every rule of PLAN 3.10 to its evidence.

**Layout accuracy test:** for each drawn underline, compare its rect with the target word's `Range.getClientRects()`. The tolerance is 2 px, at zoom 67/100/150% (the test also runs 50% and 200%, OVL-04), after scrolling the page and the inner container, inside a transformed parent, and after a compose window finishes animating.

**Performance tests**
- Typing at 60 wpm for 300 characters: Nib's input handler p95 under 2 ms (measured with `performance.mark` wrappers in test builds); no long task over 50 ms attributed to Nib (`PerformanceObserver` for `longtask`).
- Memory: open and close 50 fields; heap growth under 5 MB after garbage collection; no detached observers (check counters in test builds).

**Long tests** (`tests/long/`, Phase 5). They use the same harness and fixtures, run one at a time with `playwright.long.config.ts`, and stay out of `npm run test:e2e` and CI: the soak takes hours, the stress test minutes. Each writes a markdown report to `tests/long/reports/`; the release PR commits the run's reports.

- **Soak** (`npm run test:soak`, PLAN 5.2): a Gmail-like tab and a chat tab stay open for 4 hours. Each round opens a compose window, types a sentence at about 80 words a minute, waits for its underlines and takes one turn (Accept from a hover card; Accept, Ctrl+Z and Dismiss; a whole-message rewrite with Replace; or Fix all from the Badge), then closes the window; the chat tab types a message, waits for its underline and sends it with Enter, and every tenth round first goes to another channel and back. Every 10 minutes, with no compose window open, it samples each tab's heap after garbage collection, the renderer's DOM nodes and listeners, Nib's counters, the closed fields still in memory, the service worker's heap and storage, and the p95 of Nib's input handlers since the sample before. Pass: heap growth under 5 MB in each tab and in the service worker, nothing left watching a closed window, the chat tab's counters unchanged, no closed field kept in memory, no error logged by a page, a content script or the service worker. A sample that fails ends the run early, with a report. The report is also written at every sample, marked in progress, so a run that is stopped (a machine that restarts) keeps what it measured. `SOAK_MINUTES`, `SOAK_SAMPLE_MINUTES` and `SOAK_KEY_DELAY` shorten it for a trial; `NIB_EXTENSION_DIR` and `NIB_FIXTURE_DIR` point it at a copy of the build, so builds made meanwhile don't change it; `SOAK_SNAPSHOT_DIR` saves a heap snapshot of the Gmail-like tab at every sample, to compare two in DevTools' Memory panel when growth needs explaining.
- **Stress** (`npm run test:stress`, PLAN 5.3): ten compose windows written in turn (each gets its own three issues, Accept lands in its own window, closing them leaves nothing behind); a 20,000-character textarea (103 paragraphs, 102 typos, checked in batches of at most 8, only visible underlines drawn, the last issue accepted, a 20,007-character rewrite refused with "select a part", a 20,000-character rewrite streamed in 40 pieces, replaced and undone in one step); and 50 paragraphs pasted with Ctrl+V into a textarea, a contenteditable, ProseMirror and Quill (each paragraph asked about once, in batches of at most 8). Throughout: input handler p95 under 2 ms and no long task over 50 ms.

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

- [ ] CI green on `main`; the version number bumped in `package.json` (1.0.0 is in the Phase 5 PR; CI on `main` once it is merged)
- [ ] `npm run eval` passes every gate; report committed
- [ ] Manual checklist (section 6) passed on all Tier 1 sites; results in the PR
- [ ] Soak test (4 h) and stress test passed (PLAN 5.2, 5.3) (stress passed: `tests/long/reports/2026-12-08-stress.md`; soak: 122 of 240 minutes recorded with every limit met, the full run is open: PLAN 5.2)
- [x] Security review (PLAN 3.10) done: `grep -R "innerHTML\|outerHTML\|insertAdjacentHTML\|document.write" src` is empty; the key never leaves the background; no text in storage or logs
- [ ] No open P0/P1/P2 bugs
- [x] `CHANGELOG.md` updated; USAGE.md matches the build
- [ ] Tag pushed; GitHub release with a zipped `.output/chrome-mv3`

### How to release

Run these on your own computer from a clean checkout of `main`, after the PR is merged. The version comes from `package.json`. Sessions in the cloud can't push tags, and the tag is yours to make.

1. Build and zip, and check the build:

   ```bash
   git checkout main && git pull && npm ci && npm run check && npm run build && npm run verify:build && npm run zip
   ```

   `npm run zip` writes `.output/nib-1.0.0-chrome.zip`. Unzip it into a new folder, load it in `chrome://extensions` (Load unpacked) and do the smoke test: the popup opens, Options shows version 1.0.0, a rewrite on the practice page works.

2. Tag the merge commit and push the tag:

   ```bash
   git tag -a v1.0.0 -m "Nib 1.0.0"
   ```

   ```bash
   git push origin v1.0.0
   ```

3. Publish the release with the zip and the release notes:

   ```bash
   gh release create v1.0.0 .output/nib-1.0.0-chrome.zip --title "Nib 1.0.0" --notes-file docs/RELEASE-NOTES-1.0.0.md
   ```

   Without `gh`: GitHub → Releases → **Draft a new release**, pick the tag `v1.0.0`, title "Nib 1.0.0", paste `docs/RELEASE-NOTES-1.0.0.md`, attach the zip and publish.

4. Tick the last box above, PLAN 5.9 and the exit criteria, and set Phase 5 to Done with the tag in the status table of `CLAUDE.md`.
