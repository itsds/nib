# Nib 1.0.0

Nib is a personal writing assistant for Chromium browsers. It underlines mistakes as you write on the sites you choose, and rewrites a selection or a whole message through the Claude API with your own key. 1.0.0 is the first version meant for daily use: everything since 0.1.0, hardened and tested.

## Install

You need a Chromium browser (Chrome, Edge, Brave or Arc) and an Anthropic API key.

1. Get `nib-1.0.0-chrome.zip`, built from 1.0.0's merge commit `9fdee99`: on GitHub, Nib's repository → **Actions** → **Build** → **Run workflow** with ref `9fdee99`, then download the artifact `nib-1.0.0-chrome` from the run (Nib has no tags or GitHub releases; `docs/TESTING.md` section 9 also shows how to build it on your computer). Unzip it into a folder that won't move, for example `~/Apps/nib-1.0.0`.
2. Open `chrome://extensions` (Edge: `edge://extensions`), turn on **Developer mode**, click **Load unpacked** and pick that folder.
3. Setup opens: paste your key, click **Test**, choose your sites and a budget. Every step can be skipped.
4. Set a monthly spend limit in the Anthropic Console as well, as a safety net.

Already running a build from source? `git pull && npm ci && npm run build`, then **reload** Nib in `chrome://extensions`. Your settings, key, dictionary and usage stay.

To Chrome, Nib loaded from a different folder is a different extension, with empty settings. To switch from a source build to this zip, first use Options → **Back up and move settings** → **Export settings** (tick **Include my API key** if you want it carried over). Then remove the old Nib, load the new folder and use **Import settings…**. Sites, dictionary, style profile, checking, models and budget come across; usage history doesn't.

## What's in 1.0

- **Rewrite anywhere** (since 0.1): `Ctrl+Shift+Space`, the Nib Badge or the right-click menu. Seven modes, streaming with Cancel, a word diff, Replace, Insert below or Copy, and `Ctrl+Z` undoes a Replace.
- **Checking as you write** (0.2, 0.3): on the sites you turn on, Nib checks after you pause and underlines spelling and grammar (red), clarity (blue) and tone (violet). Cards offer Accept, Dismiss, Add to dictionary and Turn off; the Badge counts suggestions and offers **Fix all**. Works in Gmail, Outlook, ProseMirror, Lexical, Quill, Draft.js, Slate, TinyMCE, CKEditor 5, frames and shadow roots, and changes only the characters a fix touches.
- **Yours to tune** (0.4): first-run setup, sites and formality, a dictionary, a style profile, checking settings, daily and monthly budgets with a hard stop, usage by month, model and day, diagnostics, keyboard shortcuts, and settings export and import.
- **Hardening** (1.0):
  - Every error now offers a way out that works.
  - The panel and cards work by keyboard alone and with a screen reader.
  - `Ctrl+Z` straight after Replace or Accept is never undone by Nib.
  - Fixes from the soak, stress, accessibility and security reviews.

The full list is in [CHANGELOG.md](../CHANGELOG.md).

## Evidence

- Unit and end-to-end tests on fixtures for every common editor, with the mock engine; edge cases named by ID in `docs/EDGE-CASES.md`.
- A 4-hour soak test and a stress test (`tests/long/reports/`).
- Accessibility: axe-core (WCAG 2.2 AA) on every page and UI state, in light and dark, and keyboard-only flows.
- A security and privacy review (`docs/SECURITY-REVIEW.md`):
  - your key never leaves Nib's background;
  - content scripts make no network requests;
  - nothing you write is kept in storage or logs.
- Every error state, with screenshots (`docs/ERRORS.md`).
- The prompt-quality eval report: `tests/eval/reports/`.

## Limits

- Google Docs and desktop apps: Nib can't read their editors. Use the popup's **Scratchpad**.
- Password, payment, one-time-code, hidden and read-only fields are never read.
- Nib is not on the Chrome Web Store. Chrome may show a notice about developer-mode extensions; that's expected.

Personal project, not affiliated with Grammarly or Anthropic.
