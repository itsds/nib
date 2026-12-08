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

Phase 2 adds Lexical, Slate, Quill, Draft.js, shadow DOM, iframes and strict CSP.
