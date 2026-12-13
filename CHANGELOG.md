# Changelog

All notable changes to Nib. Versions follow [semantic versioning](https://semver.org); each phase of `docs/PLAN.md` is one version, and a fix between phases is a patch version (1.4.1). Dates are when the version was merged. There are no tags and no GitHub releases: a version is its merge commit on `main` (`docs/TESTING.md` section 9 lists them, and its Build workflow makes a version's zips).

## [1.4.1] — The helper's wording, and the soak on GitHub Actions (follow-up to Phase 6b, merged 2026-12-13)

A patch: Nib and Nib Helper no longer send you to a release page, which doesn't exist (there are no GitHub releases, PLAN D-12), and the 4-hour soak test runs on GitHub. No new permission, no change to what Nib sends or stores, and the same protocol: a 1.4.0 helper still works with Nib 1.4.1.

### Changed

- Options → **Desktop helper** says where Nib Helper comes from: "download it from a run of Nib’s Build workflow on GitHub, or build it yourself with `helper/packaging`" (it said "on Nib’s release page").
- When Nib and the helper don't match, Options and the helper say "the same version" instead of "the same release": "Get the helper of the same version as Nib: from a run of Nib’s Build workflow on GitHub, or build it with helper/packaging.", "Update Nib to the same version as the helper." and "Nib and Nib Helper are different versions. Use the same version of both."
- Nib and Nib Helper are 1.4.1. Use them together: the Build workflow refuses a helper whose version isn't Nib's.
- `docs/USAGE.md` section 15 no longer asks you to read the old words differently, and names the 1.4.1 files.
- The soak's report keeps the date it started in its file name, so a run past midnight writes one file.

### Added

- The **Soak** workflow (`.github/workflows/soak.yml`): `npm run test:soak` for 240 minutes on a GitHub runner, with the mock engine and no secrets. The report is the run's artifact and, for a pull request, is committed to its branch by the only job that may write. A pull request that changes the workflow runs it; on `main`, run it by hand. Code that already passed, with only docs changed since, isn't soaked again.
- The 4-hour soak passed (PLAN 5.2): run `49073307844` on this version's code met every limit, with worst heap growth 1.67 MB in a tab and 0.84 MB in the service worker (limit 5 MB). Report: `tests/long/reports/2026-12-13-soak-240min.md`.
- Tests: DSK-32's words, word for word, in the unit and Go tests, with the mismatch found mid-rewrite and a check that no message speaks of a release; the desktop E2E checks the Options text.

## [1.4.0] — Desktop helper (Phase 6b, merged 2026-12-12)

Nib's rewrite now works in any app on your computer, with **Nib Helper**, an optional program for Windows 10 (1803 or newer) and 11 and macOS 12 or newer: select text in Word, Outlook, Notepad, TextEdit or the Slack or Claude app, press **Ctrl+Alt+Space** (macOS: **Ctrl+Shift+Space**), pick a mode, and the rewrite replaces your selection. Nib does the rewrite in the browser, with your key, models, style profile and budget; the helper has no key and no prompts. Chrome, Edge, Chromium, Brave (macOS) and Firefox.

### Added

- Options → **Desktop helper**: **Use Nib Helper** (off by default; turning it on asks for the optional `nativeMessaging` permission, turning it off gives it back), whether the helper is connected and its hotkey, your Nib ID with **Copy**, and the set-up steps. **Check again** connects at once.
- Nib Helper (`helper/`, Go): a tray program with a pen nib in the notification area or the menu bar. Its menu shows the connection and the hotkey, with **Change hotkey…**, **Set up for browsers…**, **Open Nib settings**, **Remove from this computer…** and **Quit**. Set up registers it with the browsers for your user only (no administrator) and starts it at login; **Remove** takes all of it away. The same on the command line: `nib-helper install`, `uninstall`, `status`, `version`.
- The hotkey flow: copy the selection, put your clipboard back at once, a menu of Nib's modes at the pointer (**Custom…** asks for an instruction), a progress window with **Cancel** (or `Esc`, or the hotkey again), paste the rewrite, and put your clipboard back again once the app took it. The helper's own clipboard writes are left out of clipboard history and sync. Nib's messages and ways out come with it: no key, the budget (**Rewrite anyway?** when Hard stop is off), offline, a cut-off rewrite (**Paste anyway**, **Copy instead**), the review's warnings after the paste, and **Open settings** at the right section.
- It reads nothing from password fields, does nothing while macOS secure input is on or in Windows apps running as administrator, asks for Accessibility on macOS, and says so each time. A hotkey another app has is never taken: the menu and Options say so.
- `nib-helper-1.4.0-windows.zip` (`nib-helper.exe`) and `nib-helper-1.4.0-macos.zip` (`Nib Helper.app`, for Apple silicon and Intel, ad-hoc signed) are built in CI; `helper/packaging` builds them on your own computer.
- Tests: Go tests for the helper on Linux, Windows and macOS runners (the flow on fakes, and each system's clipboard and hotkey on its own runner), and a desktop E2E (`npm run test:e2e:desktop`): the real bridge started by Chromium, a scripted tray and the mock engine, with a scan of the profile for the text. CI has four new jobs: `helper-linux`, `helper-windows`, `helper-macos` and `desktop-e2e`.
- 46 new edge cases (`DSK-01` to `DSK-46`) and manual checks for Windows and macOS (`docs/TESTING.md`, section 6.5).

### Changed

- PLAN section 2: D-01 (plus the desktop helper), D-03 (Go for the helper), D-08 (desktop apps through the helper's hotkey), D-10 (installing the helper) and D-11 (Go tests and the desktop E2E). PLAN 3.10 gains rule 14, for the helper.
- The panel's rewrite and the helper's run through one runner in the background, with the same checks, settings and usage records.
- `npm run verify:build` checks that `nativeMessaging` is only optional, and that only the background calls `connectNative`; ESLint refuses `connectNative` anywhere else in `src`.

## [1.3.0] — Google Docs (Phase 6d, merged 2026-12-11)

Google Docs, Sheets and Slides, and other editors Nib can't read, are now one hotkey and one paste, in Chrome and in Firefox: select your text and press `Ctrl+C`, press `Ctrl+Shift+Space`, press `Ctrl+V` in Nib's panel, choose a mode, press **Copy** and press `Ctrl+V` in your document. It works without turning the site on, and asks for no new permission.

### Added

- On Google Docs, Sheets, Slides and Drawings and on Figma, the hotkey and right-click → **Rewrite with Nib** open Nib's clipboard panel on the page ("From your clipboard"), with the cursor in its box. The panel says each step, with `Ctrl` or `Cmd` as your computer uses. Nothing is sent until you choose a mode. **Copy** closes the panel, puts the cursor back where it was in your document, and says "Copied. Press Ctrl+V in your document." `Esc` or the hotkey again closes it at any step.
- The panel says when your clipboard had no text, when the text is over 20,000 characters, and when the browser refused to copy. A cut-off (**Incomplete**) rewrite isn't copied until you tick **Allow Copy anyway**.
- In an editor Nib doesn't know, the hotkey's in-page **Scratchpad** works the same way: the same steps, and **Copy** takes you back to paste.
- The popup on these pages says how it goes, with your hotkey as you have it set (or **Set one**). The Scratchpad is still there.
- PLAN 3.10 rule 13: Nib never reads the clipboard. Text comes in only through a paste you make. ESLint bans clipboard reads in the source, and `npm run verify:build` fails either build that has one or asks for a clipboard permission.
- A canvas-editor fixture that works like Google Docs (text drawn on a `<canvas>`, keys in a hidden frame), served at a Google Docs address in the E2E with every request answered locally (no Google page loads), and the clipboard flow's E2E in Chrome and in Firefox, with a scan of the profile for the pasted text and the rewrite.
- 20 new edge cases (`CLP-01` to `CLP-20`) and manual checks for Google Docs in Chrome and Firefox (`docs/TESTING.md`, section 6.4).

### Changed

- On Google Docs, Sheets and Slides, Nib reads nothing from the page and never edits it, even if you turned the site on: no field watcher, no Badge, no live checks; frames inside the page (Docs' hidden input frame) run nothing. The hotkey there used to open the popup.
- The Docs, Sheets and Slides file lists are ordinary pages, not editors.
- A rewrite panel opened by the hotkey on a site you haven't turned on says "Add your key" as soon as Nib knows no key is saved; before, it could miss it.

## [1.2.0] — Firefox (Phase 6a, merged 2026-12-10)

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

## [1.1.0] — LanguageTool engine (Phase 6c, merged 2026-12-09)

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

## [1.0.0] — Hardening and release (Phase 5, merged 2026-12-09)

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
