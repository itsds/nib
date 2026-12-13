# Fixture pages

Local pages that simulate real editors for E2E tests (docs/TESTING.md section 4).
`npm run build:fixtures` builds them into `.output/fixtures`, and the E2E tests
serve them on two made-up origins: `https://site.nib.test` (an enabled site) and
`https://other.nib.test` (a site you haven't turned on). Nothing leaves the
machine.

Phase 1 has:

| Fixture | Simulates |
|---|---|
| `textarea.html` | A textarea, plus a text input, search, password, email, one-time-code, read-only and opted-out fields (eligibility), a field that rewrites what you type (APL-10), a tiny field, a field re-created on every keystroke like a React remount (FLD-21), a field over 50,000 characters (FLD-19), and a sentence outside any field |
| `react-textarea.html` | React-controlled textareas, one of which ignores scripted typing (native setter fallback, APL-02) |
| `contenteditable.html` | Plain, multi-paragraph and rich editors, `plaintext-only`, `role="textbox"`, and a Gmail-style compose box with a signature and a quoted reply (SITE-GM-01) |
| `prosemirror.html` | A claude.ai-style ProseMirror editor where Enter sends and clears (SITE-CL-01) |

Phase 2 adds editors built with the real libraries from npm. Each starts with the
text in `sample.ts` (a mistake, an emoji, a repeated word, a no-break space, a
mention and a right-to-left line), which the tests import too:

| Fixture | Simulates |
|---|---|
| `lexical.html` | WhatsApp Web style: Lexical with rich text, history and a mention decorator node |
| `quill.html` | LinkedIn and Slack style: Quill 2 with a mention embed |
| `draft.html` | X style: Draft.js under React, with @mentions as styled text |
| `slate.html` | Discord style: Slate under React, with a mention as an inline void |
| `ckeditor5.html` | CKEditor 5's classic editor (GPL build) |
| `tinymce-iframe.html` | TinyMCE, self-hosted (GPL), whose editor body is inside an iframe (FLD-10) |
| `gmail-like.html` | A Gmail-style compose dock: `g_editable` bodies with a grey Smart-Compose-style suggestion, a signature and a quoted reply, and windows that open with an animation and close (TXT-12, TXT-13, FLD-07, FLD-13) |
| `shadow-dom.html` | An open shadow root holding an editor and a textarea (FLD-09, FLD-22), a closed shadow root Nib must skip, and an editor inside another editor (FLD-15) |
| `frames.html` | Editors in a `srcdoc` frame and a script-built `about:blank` frame (FLD-10), and a frame from `https://other.nib.test` (FLD-11) |
| `frame-editor.html` | The page that frame loads: one editor |
| `strict-csp.html` | A Gmail- or GitHub-style page served with a strict Content Security Policy and `require-trusted-types-for 'script'` (`STRICT_CSP` in `tests/e2e/sites.ts`): a textarea and a rich editor. The page counts policy violations so the test can check Nib caused none (PRV-07) |

Phase 3 adds:

| Fixture | Simulates |
|---|---|
| `layout-torture.html` | Underline layout (OVL-*): nested scroll containers, a fixed header that covers what scrolls under it, a transformed parent, a compose window that slides, a menu that covers a field, a wrapping issue, a dark theme, fullscreen, a 120-paragraph document, right-to-left text and a textarea. Every editor has one "teh" per paragraph for the mock engine to flag |
| `chat.html` | A Slack-style composer on the window's bottom edge where Enter sends and clears, with a note field at the top: cards must not take Enter (OVL-16), flip above the word at the edge (OVL-14), and go when the text is sent (TIM-09). Also a Send button that clears the box 400 ms later from script, a claude.ai-style contenteditable prompt reset 300 ms after Enter (SITE-CL-04), and a pushState route that hides the composer's view (TIM-12) |

Phase 6d adds:

| Fixture | Simulates |
|---|---|
| `canvas-editor.html` | A Google Docs-style canvas editor: the text is drawn on a `<canvas>`, so none is in the page's DOM; keys go to a hidden same-origin frame built with `document.open()` (so it has the page's address, as Docs' does); the editor keeps its own selection and does its own copy, cut and paste through the clipboard events. `#model` shows its text and selection for the tests, `#events` counts the clipboard, input and key events that reach the page's document from outside the editor (CLP-10), and `window.canvasEditor.setText()` sets a long text without typing it (CLP-05). The E2E also serves it at `https://docs.google.com/document/d/nib-e2e/edit` (`tests/e2e/canvas.ts`) |

For the pictures in `docs/USAGE.md`:

| Fixture | Simulates |
|---|---|
| `compose.html` | A plain email compose window (To, Subject, a contenteditable body with a few mistakes, Send), served at `https://mail.nib.test`. `tests/e2e/usage-shots.spec.ts` walks through first run, live checks, a rewrite, the Google Docs panel, the popup and Options on it, and `NIB_USAGE_SHOTS=1` saves the pictures to `docs/screenshots/` |

Two dependency notes, to keep `npm audit` clean: Draft.js pins an old `immutable`, so
`package.json` overrides it to 3.8.4 (same 3.x API, with the security fixes), and
Quill is pinned to 2.0.2 because the advisory GHSA-v3m3-f69x-jf25 affects 2.0.3 only.
