# Changelog

All notable changes to Nib. Versions follow [semantic versioning](https://semver.org); each phase of `docs/PLAN.md` is one release. Dates are when the phase was merged; 1.0.0 is dated by its tag.

## [1.2.0] — Firefox (Phase 6a)

Nib now runs in Firefox 142 or newer, on the desktop, with the same features as in Chrome: rewrites, live checks with Claude, LanguageTool or hybrid, cards, the Badge, **Fix all**, Options, the popup, the dictionary, budgets and usage, the hotkeys and the context menu. Chrome's version is unchanged.

### Added

- `npm run build:firefox` builds the Firefox add-on into `.output/firefox-mv3`; `npm run zip:firefox` zips it with its sources. Load it as a temporary add-on to try it (`docs/USAGE.md`, section 14).
- `npm run sign:firefox` signs it as an **unlisted** add-on on addons.mozilla.org with `web-ext sign --channel unlisted`, so it installs for good: only you have the file. Your AMO credentials come from `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` in your terminal, never from the repository; `-- --dry-run` checks everything without contacting Mozilla. The sources zip rebuilds to a byte-identical add-on, and the README says how, for Mozilla's reviewers.
- Firefox's install prompt says what Nib sends: the text you write on websites, and in mail and chats, to Anthropic or your LanguageTool server.
- `npm run lint:firefox` runs Mozilla's add-on linter on the build and fails on any error or any warning that isn't explained.
- A Firefox E2E (`npm run test:e2e:firefox`): Playwright's Firefox with the mock engine and the fake LanguageTool server, through Firefox's remote debugging protocol. CI now has a `firefox` job: the build, `verify:build`, the linter and the Firefox E2E.
- Firefox's ways show in the text: access prompts, the shortcuts page (`about:addons` → **Manage Extension Shortcuts**), the pages where Nib can't run (Firefox's own pages, addons.mozilla.org, reader view, PDFs), and Firefox's version in diagnostics.
- 14 new edge cases (`FFX-01` to `FFX-14`) and a manual Firefox checklist (`docs/TESTING.md`, section 6.3).

### Changed

- Locked decisions D-05, D-09, D-10 and D-11 (`docs/PLAN.md`, section 2) gain their Firefox parts: the background is an event page in Firefox; the API key lives in Nib's own IndexedDB there, because Firefox can't keep `storage.local` from content scripts; Firefox installs Nib as a temporary or a signed unlisted add-on; and testing adds the Firefox E2E.
- `npm run verify:build` checks both builds, Chrome's and Firefox's, including Firefox's own manifest fields.
- Nothing in Nib tries `eval` any more, not even zod's probe for its faster parser (zod runs `jitless`); Firefox reported each refused probe as an error.
- In Firefox, a running rewrite keeps the event page awake; a site you ask for in the popup is turned on once Firefox gives access, even if the popup closed; access you give in `about:addons` turns no site on by itself.
- `docs/TESTING.md`, section 9: each version is built and tagged from its own merge commit (1.0.0 from `9fdee99`, 1.1.0 from `8eb09fb`), never from `main`'s HEAD.

## [1.1.0] — LanguageTool engine (Phase 6c)

Live checks can now run on a free LanguageTool server on your own computer, with no API key. Claude stays the default, and rewrites always use Claude.

### Added

- Options → **Checking engine**: **Claude** (the default), **LanguageTool** or **Hybrid** (spelling, grammar and punctuation from LanguageTool; word choice, clarity and tone from Claude). It says what each sends where, takes your server's address (`http://localhost:8081` by default; plain http only on this computer), and has **Test connection**, which sends a fixed sentence, never your text.
- LanguageTool's suggestions work like Claude's: underlines, cards, **Accept**, **Fix all**, **Dismiss**, your dictionary, the English variety, casual and formal sites, and "Only clear mistakes". Names it doesn't know (also after "Dr.", "Ms." and other titles) and text that isn't English are left alone, and so are fixes that only add accents ("cafe" → "café") or, on casual sites, only change capitals.
- With LanguageTool alone, Nib works fully without a key: no red **!** for a missing key, and the rewrite panel says plainly that rewrites need one. In Hybrid without a key, at a budget cap or offline, LanguageTool's half still runs.
- A server on this computer keeps checking while you're offline.
- LanguageTool checks cost $0: **Usage** lists them as "LanguageTool (your server, free)", and they never count toward your budget.
- Six new errors, each with its message and a button to **Checking engine**: the server isn't running, a wrong address, too slow, an answer that isn't LanguageTool's, an error from the server, and no access (`docs/ERRORS.md`).
- `npm run eval -- --engine languagetool` runs the eval dataset through your LanguageTool server; `--engine hybrid` (needs a key) runs both halves. The first report, from a LanguageTool 6.8 server (`tests/eval/reports/2026-12-09-languagetool-lt2.md`): precision 84.7% and recall 68.6%, below the gates set for Claude (90% and 80%), so LanguageTool catches fewer mistakes than Claude and gives more wrong ones; false alarms 4.4%, anchoring, injection and non-English text pass; 0.06 s a check; $0.
- `verify:build` fails if any bundle but the background holds LanguageTool's endpoint, or if the background doesn't.
- The user guide explains how to start LanguageTool with Docker (`docs/USAGE.md`, section 8).

### Changed

- Locked decision D-05: live checks may use LanguageTool as well as Claude (`docs/PLAN.md`, section 2). Chrome's access to your server's host is asked for when you choose LanguageTool or Hybrid, never at install, and given back when you switch back to Claude, unless a site you turned on uses the same host (PLAN 3.9).
- Turning off a site no longer takes away access that another site on the same host, or your LanguageTool server, still needs.
- The diagnostics report says which engine checks and whether its server is on this computer, never its address.

## [1.0.0] — Hardening and release (Phase 5)

The first version ready for daily use. Nothing new to learn: Phase 5 hardens what Phases 0–4 built and adds the evidence that it holds.

### Added

- **Soak test** (`npm run test:soak`): 4 hours of simulated writing in a Gmail-like tab and a chat tab with the mock engine, sampling memory, observers and storage every 10 minutes. The report is in `tests/long/reports/`.
- **Stress test** (`npm run test:stress`): ten compose windows at once, a 20,000-character field, and 50 paragraphs pasted into a textarea, a contenteditable, ProseMirror and Quill.
- **Accessibility tests**: axe-core (WCAG 2.2 AA) on every Nib page and every state of Nib's UI on a page, in the light and the dark theme, and keyboard-only flows that check focus is never trapped or lost.
- **Error states** (`docs/ERRORS.md`): every error code with its message, where it shows, what you can do, and a screenshot.
- **Security review** (`docs/SECURITY-REVIEW.md`): each rule of PLAN 3.10 with its evidence, a test that a content script is refused Nib's storage, and a scan that none of your text, nor Claude's, reaches Nib's storage on disk.
- The manual checklist's results tables for v1.0 (`docs/TESTING.md`, sections 6.1 and 6.2).

### Changed

- Errors offer the right way out: a wrong model opens Options at **Models**, a billing or permission problem links to the Anthropic Console, a spending cap opens **Budget**, and "Text too long" no longer offers Retry. The Badge's panel offers the same when live checking stops on an error.
- When the monthly cap is used up, the Badge says so and live checks wait until the 1st, not until midnight (NET-12).
- Screen readers hear "Rewrite ready." when a rewrite finishes, and a card's reason is read with it.
- Options opens at the section an error points to, and moves focus there; an Options tab that is already open is reused.
- Suggestions in the Badge's list are read as a sentence ("Grammar: has, change to have.") and named by the words they show.
- The background accepts diagnostics from content scripts only for their own kinds (how an edit went in, Fix all) and counts (PRV-10).

### Fixed

- `Ctrl+Z` straight after **Replace** or **Accept**, while Nib was still reading its edit back, made Nib put the edit back over your undo (APL-14).
- Focus fell to the page when the panel's button you pressed went away or turned disabled (Retry, Cancel, a mode while it ran), so `Esc` no longer reached Nib (RWR-18).
- With text too long or empty, the panel opened without focus and `Esc` couldn't close it (RWR-17).
- The E2E test hook no longer keeps closed fields in memory (test builds only; production builds never had it).

## [0.4.0] — Personalisation, privacy and cost controls (Phase 4, merged 2026-12-08)

### Added

- First-run setup: key and Test, preset sites, budget, the practice page. Every step can be skipped.
- Options → **Sites**: the live switch and formality per site; add and remove sites. The popup has the same controls for the site you're on.
- Options → **Dictionary**: add, remove, search, import and export; "Add “…” to Nib's dictionary" in the right-click menu.
- Options → **Your writing** and **Live checking**: English variety, style profile, types, "Also likely mistakes", pause length, the Badge, and hiding Chrome's own spelling underlines.
- Daily and monthly budgets with a warning at 80% and a hard stop; Options → **Usage** by month, model and day.
- Options → **Diagnostics** (metadata only) with Copy diagnostics; settings export and import (the key only when you tick it).
- Options → **Keyboard shortcuts**; the `toggle-site` hotkey turns checking as you type on or off for the site you're on.

### Changed

- The next-underline hotkey moved from `Alt+Shift+N` to `Alt+Shift+J`: Chrome 158 keeps `Alt+Shift+N` for itself (EXT-13).

## [0.3.0] — Live checking and underlines (Phase 3, merged 2026-12-08)

### Added

- On sites you turn on, Nib checks after you pause and underlines mistakes: red for spelling and grammar, blue for clarity and word choice, violet for tone.
- Cards with Accept, Dismiss (30 days, in every tab), Add to dictionary and Turn off this type; `Alt+Shift+N` opens a focused card.
- The Badge counts suggestions and shows checking, all good, paused, offline, budget and errors; its panel lists suggestions and offers **Fix all**.
- Sending or clearing a message takes its underlines away; route changes clean up.
- The prompt-quality eval (`npm run eval`): 150 items, gates for precision, recall, false alarms, anchoring, injection and non-English text.

## [0.2.0] — Text engine and editor adapters (Phase 2, merged 2026-12-08)

### Added

- Exact text extraction and offset maps for every common editor: Gmail, Outlook, ProseMirror, Lexical, Quill, Draft.js, Slate, TinyMCE, CKEditor 5, frames and shadow roots.
- Masks for URLs, emails, code, mentions, hashtags and placeholders; anchoring by context; minimal edits.
- Applier v2: insertText, then beforeinput, then paste, then the clipboard; every edit read back and rolled back on a mismatch.
- A developer build with a debug overlay (`npm run build:debug`), and a one-time notice when another checker runs on the page.

## [0.1.0] — Rewrite MVP (Phase 1, merged 2026-12-08)

### Added

- Rewrite a selection or the whole message on any site: `Ctrl+Shift+Space`, the Nib Badge or the context menu. Modes: Fix only, Polish, Professional, Friendly, Concise, Simplify, Custom.
- Streaming with Cancel; word diff; warnings for missing facts, odd length and simplified formatting; Replace, Insert below, Copy, Retry and Back to original; `Ctrl+Z` undoes a Replace.
- The popup: this site on or off, pause, today's spend, the Scratchpad; the practice page.

## [0.0.1] — Foundation (Phase 0, merged 2026-12-07)

### Added

- WXT, TypeScript, Preact, Manifest V3; lint rules for the security rules; unit and E2E test harnesses; CI.
- Settings with migrations; typed, validated messages; a metadata-only logger.
- The Options page's API key section with Test; the engine interface, the mock engine and error mapping.
