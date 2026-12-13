# Nib

A personal, Grammarly-style writing assistant for the browser. Nib underlines real mistakes as you type in Gmail, claude.ai, LinkedIn, Slack and more, fixes them in one click, and rewrites a selection or a whole message on demand: polish, professional, friendly, concise. It runs on the Claude API with your own key, or, for live checks, on a free LanguageTool server you run yourself, with no key at all.

**Status:** v1.4. Phases 0 to 4 are done, and Phase 5 (hardening and release v1.0) is done except for the steps that need a person or an API key: the manual checklist on real sites, the final prompt eval and three days of real use (the 4-hour soak passed on GitHub Actions in 1.4.1). Phase 6c adds a second live-check engine: a LanguageTool server you run (Docker or Java), alone or as a hybrid with Claude, chosen in Options → **Checking engine**. Rewrites always use Claude. Phase 6a brings Nib to Firefox (142 or newer) with the same features, as a temporary add-on or your own copy signed by Mozilla as an unlisted add-on. Phase 6d makes Google Docs, Sheets and Slides (and other editors Nib can't read) one hotkey and one paste: copy in your document, press the hotkey, paste into Nib's panel, choose a mode, **Copy**, paste back. Nib reads nothing from those pages, never reads your clipboard itself and asks for no new permission. Phase 6b adds **Nib Helper**, an optional program for Windows and macOS: select text in any app (Word, the Slack or Claude app), press its hotkey, pick a mode, and the rewrite is pasted back. It hands the text to Nib in the browser over native messaging, so your key, prompts, settings and budget stay in Nib, and puts your clipboard back. See [CHANGELOG.md](CHANGELOG.md). Nib tests and saves your API key and rewrites text on any site: the hotkey, the Nib badge or the context menu open a panel that streams a rewrite you can Replace, Insert below or Copy, and `Ctrl+Z` undoes it. On sites you turn on, Nib checks as you write: after a pause it underlines mistakes in red, blue or violet, a card offers the fix with Accept, Dismiss, Add to dictionary and Turn off, the Badge counts the suggestions and offers **Fix all**, and sending a message clears its underlines. A first run walks you through the key, your sites and a budget. Options manages your sites, dictionary, style profile and checking settings, daily and monthly caps with a hard stop, usage by month, model and day, diagnostics for bug reports, keyboard shortcuts, and settings export and import. The popup turns Nib on or off per site, sets its formality, pauses it, shows the day's and month's spend and has a Scratchpad, and there is a practice page. Nib reads every common editor exactly (Gmail, Outlook, ProseMirror, Lexical, Quill, Draft.js, Slate, TinyMCE, CKEditor 5, frames and shadow roots) and edits only the characters a fix changes. See the status table in [CLAUDE.md](CLAUDE.md) and the phases in [docs/PLAN.md](docs/PLAN.md).

<img src="docs/screenshots/card.png" width="720" alt="Nib in an email: red, violet and blue underlines, and the card for realy offering really, with Dismiss, Add to dictionary and Turn off spelling">

More pictures, of first run, rewrites, Google Docs, the popup and Options, are in [docs/USAGE.md](docs/USAGE.md).

## Quick start

You need Node.js 24 LTS (22.18 or newer works), Git, and a Chromium browser (Chrome, Edge, Brave or Arc) or Firefox 142 or newer.

```bash
git clone https://github.com/<you>/nib.git ~/Apps/nib
```

```bash
cd ~/Apps/nib && npm ci && npm run build
```

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `~/Apps/nib/.output/chrome-mv3`. No Node.js? Take a ready build from the **Build** workflow instead ([docs/USAGE.md](docs/USAGE.md) section 2).
2. The Nib options page opens. Paste your Anthropic API key (Console → API keys) and click **Test**. You should see ✓.
3. Set a monthly spend limit in the Anthropic Console as a safety net.

No key yet? Live checks can run on LanguageTool, free and on your computer: start it with `docker run -d --name languagetool -p 8081:8010 --restart unless-stopped erikvl87/languagetool`, then choose **LanguageTool** in Options → **Checking engine** and click **Test connection**. Rewrites still need a key. [docs/USAGE.md](docs/USAGE.md) section 8 has the details.

**Firefox** (142 or newer): `npm run build:firefox`, then load `.output/firefox-mv3` as a temporary add-on, or sign your own copy as an unlisted add-on with `npm run sign:firefox`. [docs/USAGE.md](docs/USAGE.md) section 14 has both.

**Nib Helper** (Windows 10 1803+ or 11, macOS 12+): turn on Options → **Desktop helper**, download the helper from a run of the **Build** workflow (GitHub → **Actions** → **Build** → **Run workflow**) or build it with `helper/packaging`, open it, choose **Set up for browsers…** in its menu and paste your Nib ID. [docs/USAGE.md](docs/USAGE.md) section 15 has the steps for each system.

[docs/USAGE.md](docs/USAGE.md) has the full guide.

## Development

| Command | What it does |
|---|---|
| `npm run dev` | WXT dev mode with hot reload |
| `npm run build` | Production build into `.output/chrome-mv3` |
| `npm run check` | Typecheck, lint, format check, unit tests with coverage |
| `npm run test:e2e` | Builds with the mock engine, then runs Playwright against the real extension. Costs nothing |
| `npm run test:soak` / `npm run test:stress` | The long runs: a 4-hour soak and the stress cases, on fixtures with the mock engine. Not in CI |
| GitHub → Actions → **Soak** → **Run workflow** | The 4-hour soak on a GitHub runner, so no computer has to stay awake; its report is the run's artifact and is committed to the branch. A pull request that changes the workflow runs it too. [docs/TESTING.md](docs/TESTING.md) section 8 |
| `npm run build:debug` | A developer build with the debug overlay, in `.output/chrome-mv3-debug` |
| `npm run zip` | Zips the production build into `.output/nib-<version>-chrome.zip` |
| `npm run build:firefox` / `npm run zip:firefox` | The Firefox build in `.output/firefox-mv3`, and its zip with the sources zip next to it |
| `npm run lint:firefox` | Mozilla's add-on linter (`web-ext lint`) on the Firefox build |
| `npm run test:e2e:firefox` | The Firefox E2E: Playwright's Firefox with the mock engine. Runs in CI |
| `npm run sign:firefox` | Signs the Firefox build as an unlisted add-on on addons.mozilla.org (needs your AMO API credentials; `-- --dry-run` doesn't) |
| `npm run test:e2e:desktop` | The desktop E2E: the extension's desktop E2E build, the real bridge Chromium starts, and a scripted tray, with the mock engine. Needs Go 1.26. Runs in CI on Linux |
| `cd helper && go test ./...` | The desktop helper's Go tests (its Windows and macOS layers are tested on those systems in CI) |
| `bash helper/packaging/package-windows.sh` / `package-macos.sh` | Builds and zips Nib Helper for Windows (anywhere) or macOS (on a Mac), into `helper/dist/` |
| GitHub → Actions → **Build** → **Run workflow** | Builds one version's zips from one commit (a version is its merge commit: there are no tags or GitHub releases): Chrome, Firefox (unsigned) and Nib Helper for Windows and macOS, kept 90 days as the run's artifacts. [docs/TESTING.md](docs/TESTING.md) section 9 lists each version's commit |
| `npm run verify:build` | Checks both production builds, Chrome's and Firefox's: manifest, no mock code, the key stays in the background, no clipboard reads |
| `npm run eval` | Prompt-quality eval against the real API (needs `ANTHROPIC_API_KEY`; costs cents). `npm run eval -- --dry-run` is free, and so is `npm run eval -- --engine languagetool` against your LanguageTool server |

Unit and E2E tests never call the Claude API. Only `npm run eval` does, and it prints what it spent. E2E tests for LanguageTool use a fake server the fixtures start, with replies recorded from a real one: no Docker and no network.

| Document | Contents |
|---|---|
| [docs/PLAN.md](docs/PLAN.md) | Decisions, architecture, phases, exit criteria |
| [docs/EDGE-CASES.md](docs/EDGE-CASES.md) | Every edge case with expected behaviour and its test |
| [docs/TESTING.md](docs/TESTING.md) | Tests, fixtures, eval gates, manual and release checklists, how to get a version |
| [docs/USAGE.md](docs/USAGE.md) | Install, daily use, shortcuts, costs, troubleshooting |
| [docs/ERRORS.md](docs/ERRORS.md) | Every error state with a screenshot |
| [docs/SECURITY-REVIEW.md](docs/SECURITY-REVIEW.md) | The security and privacy review: v1.0, then LanguageTool (v1.1), Firefox (v1.2), Google Docs (v1.3) and the desktop helper (v1.4) |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |
| [CLAUDE.md](CLAUDE.md) | Rules for Claude Code sessions in this repo |

## Building from source (for addons.mozilla.org's reviewers)

The Firefox add-on is built from this source with no changes by hand. Its code is bundled and minified by [WXT](https://wxt.dev) (Vite), so the sources zip comes with every signed version.

1. Use Node.js 24 LTS (`.nvmrc`; 22.18 or newer works) and the npm that comes with it, on Linux, macOS or Windows.
2. In the folder with these sources, install the exact dependencies from `package-lock.json`, then build:

```bash
npm ci
npm run build:firefox
```

3. The add-on is in `.output/firefox-mv3`: its files match the signed version's. `npm run zip:firefox` zips it as `.output/nib-<version>-firefox.zip`.

Nib loads no remote code: everything it runs comes from these sources and the locked dependencies. `npm run verify:build` and `npm run lint:firefox` check the result.

Personal project, not affiliated with Grammarly, Anthropic or Mozilla.
