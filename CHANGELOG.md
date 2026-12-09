# Changelog

All notable changes to Nib. Versions follow [semantic versioning](https://semver.org); each phase of `docs/PLAN.md` is one release. Dates are when the phase was merged; 1.0.0 is dated by its tag.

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
