# CLAUDE.md — rules for working in this repo

**Nib** is a personal, Grammarly-style browser extension (Chromium, Manifest V3, WXT + TypeScript + Preact) that underlines writing mistakes and rewrites text through the Claude API.

## Source of truth

- `docs/PLAN.md`: locked decisions (section 2), architecture (section 3), phases with tasks and exit criteria (section 5). **Follow it.**
- `docs/EDGE-CASES.md`: edge cases with IDs. Name tests by ID: `it('TXT-07: …')`.
- `docs/TESTING.md`: test strategy, fixtures, eval gates, manual checklist, release checklist.
- `docs/USAGE.md`: user-facing behaviour. Keep it true to the build, its pictures too (`NIB_USAGE_SHOTS=1 npx playwright test usage-shots` retakes them).

## Status

| Phase | Name | Status |
|---|---|---|
| 0 | Foundation | Done |
| 1 | Rewrite MVP | Done |
| 2 | Text engine and editor adapters | Done |
| 3 | Live checking and underlines | Done (real eval run open: needs an API key) |
| 4 | Personalisation, privacy and cost controls | Done |
| 5 | Hardening and release v1.0 | Done (open, yours: 5.1 checks on real sites, 5.7 eval with a key, 3 days of use) |
| 6 | Optional add-ons | 6c (LanguageTool engine, v1.1.0) Done; 6a (Firefox, v1.2.0) Done (open, yours: the Firefox checks in TESTING 6.3 and signing with your AMO credentials); 6d (Google Docs, v1.3.0) Done (open, yours: the Google Docs checks in TESTING 6.4); 6b (desktop helper, v1.4.0) Done (open, yours: the Windows and macOS checks in TESTING 6.5); 1.4.1 follow-up (the helper's wording, the soak on GitHub Actions) Done |

## Workflow for every session

1. Read this file, then the current phase in `docs/PLAN.md`, then `docs/EDGE-CASES.md` and `docs/TESTING.md`.
2. Work on branch `phase-N-<slug>`. Do the tasks in order and tick their checkboxes in PLAN.md as you finish them.
3. Cover every edge-case ID listed for the phase with tests named by ID. A new edge case found → add a row first, then fix it.
4. Before every push: `npm run check` and `npm run test:e2e` must be green.
5. Prompt, model or effort changed → run `npm run eval` and commit the report.
6. Finish the phase: bump the version in `package.json`, add its `CHANGELOG.md` entry, update the status table above, open a PR with a summary, and give the user the "Your hands-on check" steps. No git tags and no GitHub releases (PLAN D-12): the merge commit is the version; once it merges, add its row to `docs/TESTING.md` section 9.
7. Never change a locked decision (PLAN section 2) silently. Propose it in the PR with a reason and update the table.

## Non-negotiable rules

- **Security and privacy (PLAN 3.10):** the API key stays in the background (never in content scripts, pages, logs or default exports). Content scripts make no network requests. No `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write` (lint enforced). Model output is rendered as text only. Never read password, payment, OTP, hidden or read-only fields. Read nothing on sites that aren't enabled unless the user acts. No raw text in storage or logs.
- **Editor safety:** never change the editor's DOM except through `content/apply.ts`. Always verify an edit by reading it back; roll back on mismatch. Underlines and UI live in Nib's own Shadow DOM layer, never inside the editor.
- **Performance:** no layout reads or heavy work in `input` / `keydown` handlers. Batch DOM reads, then writes, in `requestAnimationFrame`. Respect the budgets in TESTING.md.
- **Claude API:** load the `claude-api` skill before writing or changing engine code, and copy SDK syntax from it.
    - Models come from settings (defaults `claude-haiku-5-5` for checks, `claude-opus-5-5` for rewrites).
    - Never send `temperature`, `top_p` or `top_k`. No assistant prefill.
    - Checks use structured outputs plus zod validation. Rewrites stream.
    - Opus 5.5 rewrites enable server-side refusal fallbacks.
    - Always check `stop_reason` (`refusal`, `max_tokens`) before reading content.
    - Prices live in `src/core/cost.ts`.
- **Tests don't spend money:** E2E uses `MockEngine`, and a fake LanguageTool server (`tests/e2e/languagetool-server.ts`) for the LanguageTool engine. Only `npm run eval` calls the real API; `npm run eval -- --engine languagetool` calls only your LanguageTool server.
- **LanguageTool (Phase 6c):** called only from the background, like Claude. Plain http only to this computer. Its address never goes to content scripts, logs or diagnostics. A mapping change bumps `LT_MAPPING_VERSION` and comes with a `--engine languagetool` eval report.

## Commands

```bash
npm run dev        # WXT dev mode with hot reload
npm run build      # production build -> .output/chrome-mv3
npm run build:debug # developer build with the debug overlay -> .output/chrome-mv3-debug
npm run check      # typecheck + lint + format check + unit tests
npm run test:e2e   # Playwright against fixtures with the mock engine
npm run eval       # prompt-quality eval against the real API (costs cents)
npm run test:soak  # the 4-hour soak (PLAN 5.2); the Soak workflow (.github/workflows/soak.yml) runs it on GitHub Actions
npm run build:firefox    # Firefox build -> .output/firefox-mv3 (lint:firefox runs Mozilla's linter on it)
npm run test:e2e:firefox # Firefox E2E with the mock engine (runs in CI; Playwright's Firefox can't be downloaded in a cloud session)
npm run sign:firefox     # sign as an unlisted add-on on AMO (the user's own credentials; never in a session)
npm run test:e2e:desktop # desktop E2E: the real helper bridge, a scripted tray, the mock engine (needs Go)
cd helper && go test ./... # the desktop helper's Go tests (Phase 6b)
```

## Naming

The working name is "Nib". If the repository uses another name, rename in Phase 0: replace `Nib`/`nib` in docs, the manifest name, the package name and UI strings, in one commit.
