# Nib — Edge-Case Catalog

Every row has an ID. Tests that prove a row include the ID in their name, for example `it('TXT-07: ambiguous repeat is dropped')`. When a new edge case is found (usually from a bug), add a row before fixing it.

**Test column:** U = unit test · E = Playwright E2E on fixtures · EF = the Firefox E2E (`tests/e2e-firefox`, Phase 6a; for `CLP-*`, on the canvas-editor fixture) · M = manual check on the real site · V = prompt eval (for `LTE-*`, the LanguageTool eval run) · G = Go test of the desktop helper (Phase 6b) · ED = the desktop E2E (`tests/e2e-desktop`, Phase 6b).
**Phase column:** the phase that must handle it (see `docs/PLAN.md`, section 5).

## FLD — Finding fields and deciding if they are eligible

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| FLD-01 | Plain `<textarea>` | Support live checks and rewrite | 1/3 | E |
| FLD-02 | Single-line `<input type=text>` or search box | Support rewrite; live check only if ≥ 3 words; skip search inputs (`type=search`, `role=searchbox`) for live checks | 1/3 | E |
| FLD-03 | Password, email, url, tel, number, date or hidden inputs | Never read or touch them | 1 | U+E |
| FLD-04 | `autocomplete` is `cc-*`, `one-time-code`, `current-password` or `new-password` | Never read or touch them | 1 | U+E |
| FLD-05 | `contenteditable="true"`, `"plaintext-only"` or `role="textbox"` | Support it | 1 | E |
| FLD-06 | Field is `readonly`, `disabled`, `aria-readonly` or `aria-disabled` | Skip it | 1 | E |
| FLD-07 | Field is hidden or tiny (display none, visibility hidden, opacity 0, under 20 px wide or 12 px tall; a compact one-line input can be under 20 px tall) | Skip it; re-check eligibility when it becomes visible | 1 | E |
| FLD-08 | Code editors (CodeMirror, Monaco, Ace) or fields marked `data-gramm="false"`, `data-gramm_editor="false"`, `data-enable-grammarly="false"` | Skip them | 1 | E |
| FLD-09 | Field inside an open shadow root | Detect it through `event.composedPath()` | 2 | E |
| FLD-10 | Field inside a same-origin, `about:blank` or `srcdoc` iframe (TinyMCE, CKEditor 4) | Support it (`allFrames`, `matchOriginAsFallback`) | 2 | E |
| FLD-11 | Field inside a cross-origin iframe | Support it only if that origin is enabled; otherwise don't touch it | 2 | E |
| FLD-12 | Fields created later (SPA routes, Gmail compose windows) | Find them on focus (delegated listener), not by scanning the page | 1 | E |
| FLD-13 | Field removed (compose closed, message sent, route change) | Destroy the adapter, disconnect observers, cancel requests, remove underlines; no memory leak | 2/3 | E |
| FLD-14 | Several fields or compose windows on one page | Keep separate state per field; check only fields that are focused or recently edited | 3 | E |
| FLD-15 | An editable element inside another editable element | Attach to the outermost editing host | 2 | E |
| FLD-16 | `contenteditable=false` islands (mentions, chips, attachments, inline images) | Treat each as one opaque character; never edit across one | 2 | U+E |
| FLD-17 | `spellcheck="false"` on a field | Respect it on `<input>`; ignore it for the main editor on enabled sites. "Hide browser spellcheck" never overrides the site's own value | 1/4 | E |
| FLD-18 | Canvas editors (Google Docs, Sheets) | Read nothing there. Since Phase 6d the hotkey opens the clipboard panel (CLP-*) and the popup says how, with the Scratchpad (before: the popup said "This editor isn't supported — use the Scratchpad") | 1, 6d | U+M |
| FLD-19 | Field with more than 50,000 characters | Turn live check off for that field (tooltip explains why); rewriting a selection still works | 2 | E |
| FLD-20 | Grammarly or another checker is also active | Show a one-time notice suggesting you disable one per site; keep working | 2 | E |
| FLD-21 | Site re-creates the editor element while you type (React remount) | Re-attach to the new element and dispose of the old state | 2 | E |
| FLD-22 | Focus moves between two fields inside the same shadow root (the focus events stop at that root and never reach the document) | Also listen for focus on every open shadow root a focused field is in | 2 | E |

## TXT — Text model, offsets and mapping

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| TXT-01 | Block elements (`div`, `p`, `li`, `h1`–`h6`, `blockquote`, `pre`) and `<br>` | Turn them into paragraph breaks; map offsets back exactly | 2 | U+E |
| TXT-02 | `&nbsp;` and runs of spaces (common in Gmail) | Send normal spaces to the model; keep a one-to-one mapping | 2 | U |
| TXT-03 | Zero-width characters (U+200B/C/D, U+FEFF) and soft hyphens | Leave them out of the model text via the index map; never delete them from the page | 2 | U |
| TXT-04 | Emoji, skin tones, ZWJ sequences, flags, surrogate pairs | Never split one; ranges never cut inside a grapheme | 2 | U |
| TXT-05 | Curly vs straight quotes and apostrophes, en/em dashes, the ellipsis character | Compare in normalised form; keep your quote style unless the issue is about quotes | 2 | U |
| TXT-06 | Unicode composed vs decomposed (é) | Compare in NFC with an index map | 2 | U |
| TXT-07 | The same phrase appears several times | Pick the right one using context; if still ambiguous, drop the issue | 2 | U |
| TXT-08 | Model returns an `original` that isn't in the text | Drop it; count it in diagnostics | 2/3 | U |
| TXT-09 | Replacement equals the original, or differs only in irrelevant whitespace | Drop it | 3 | U |
| TXT-10 | Overlapping issues | Keep the higher-priority one (correctness and high confidence first); drop the rest | 3 | U |
| TXT-11 | URLs, emails, file paths, inline code, fenced code, markdown link targets, @mentions, #hashtags, `{placeholders}`, XML-like tags | Mask them; drop any issue that touches a masked span | 2 | U+V |
| TXT-12 | Hidden text in the DOM (display none, `aria-hidden` ghost text such as Gmail Smart Compose, placeholders) | Leave it out of the model text | 2 | E+M |
| TXT-13 | Gmail quoted text (`.gmail_quote`, trimmed content) and signature (`.gmail_signature`); Outlook reply history | Exclude them from checks and from whole-message rewrites | 2 | E+M |
| TXT-14 | Right-to-left and mixed-direction text | Map in logical order; draw underlines from client rects; skip non-English RTL paragraphs | 2 | E |
| TXT-15 | Mixed-language or romanised non-English text (e.g. Hinglish) | Never "correct" it into English; skip the paragraph | 2/3 | V |
| TXT-16 | Paragraph longer than 2,000 characters | Split it by sentence and check each part with neighbouring context | 2 | U |
| TXT-17 | Empty, whitespace-only or very short text (under 3 words) | Send no request | 3 | U |
| TXT-18 | Lists and tables in rich editors | Treat each item or cell as its own segment | 2 | E |
| TXT-19 | Shift+Enter line breaks inside a paragraph | Keep them as `\n`; drop issues that span a line break | 2 | U |
| TXT-20 | Emoji drawn as images (`<img alt="😀">`) | Treat each as one opaque character | 2 | E |
| TXT-21 | All caps, headings, names, product names | Don't "fix" their capitalisation | 3 | V |
| TXT-22 | Tabs and special spaces (thin space, narrow nbsp) | Normalise with exact mapping | 2 | U |

## TIM — Timing, concurrency and stale results

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| TIM-01 | You keep typing while a check is in flight | Re-anchor results against the current text; drop issues in changed parts; never show an underline on the wrong words | 3 | E (fuzz) |
| TIM-02 | You edit inside an underlined word | Remove that underline at once, before any re-check | 3 | E |
| TIM-03 | You edit before an issue (offsets shift) | Re-anchor the remaining issues by their text, not by old offsets | 3 | E |
| TIM-04 | IME composition (Hindi, Chinese, Japanese…), dead keys, macOS press-and-hold accents | No checks, no layout writes and no applying while composing; resume after `compositionend` | 3 | E |
| TIM-05 | Fast typing | Debounce; at most 1 request in flight and 1 queued per field (the newest replaces the queued one); discard old responses by version | 3 | U+E |
| TIM-06 | Pasting a large text | Batch by paragraph, visible ones first; queue the rest within rate and budget limits | 3 | E |
| TIM-07 | Undo or redo (Ctrl+Z / Ctrl+Y) | Treat it as a normal edit and re-check; after Accept, one Ctrl+Z restores the original | 1/3 | E+M |
| TIM-08 | Fix all | Apply from last to first, re-verifying each; skip stale ones and report "Applied 5 of 6" | 3 | E |
| TIM-09 | Message sent or field cleared by the site | Clear underlines; cancel requests | 3 | E+M |
| TIM-10 | Tab hidden or window minimised | Pause checks; when visible again, check only changed paragraphs | 3 | E |
| TIM-11 | Focus moves to another field | Keep the old field's underlines while they're visible; don't check it again until it's edited | 3 | E |
| TIM-12 | SPA route change | Dispose of all adapters on the old view | 3 | E |
| TIM-13 | Service worker restarts mid-request | Check: time out and retry once. Rewrite: show "Connection lost — Retry" | 1/3 | E |
| TIM-14 | Typing in two tabs at once | Share the global concurrency and rate limits fairly | 3 | U |
| TIM-15 | Response arrives after the field was destroyed | Drop it silently | 3 | E |
| TIM-16 | You accept a fix while a re-check of that paragraph is in flight | The accept wins; discard the in-flight result (version bump) | 3 | E |

## OVL — Underlines, cards and the Badge

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| OVL-01 | Page scroll and inner scroll containers | Underlines follow; re-layout on scroll (capture, passive) in rAF | 3 | E |
| OVL-02 | Field scrolled internally | Hide underlines outside the visible area (clip) | 3 | E |
| OVL-03 | Window resize; auto-growing chat boxes | Re-layout (ResizeObserver) | 3 | E |
| OVL-04 | Browser zoom 50–200%; OS display scaling | Positions stay correct | 3 | E |
| OVL-05 | CSS transforms on ancestors; animating compose windows | Use `getClientRects()`; re-layout on `transitionend` / `animationend` plus one extra frame | 3 | E |
| OVL-06 | Web fonts finish loading after the first layout | Re-layout on `document.fonts` `loadingdone` | 3 | E |
| OVL-07 | A site popup, menu or modal covers the field | Hide the covered underlines (`elementFromPoint` check) | 3 | E |
| OVL-08 | Field partly off-screen or in a collapsed container | Draw only the visible rects | 3 | E |
| OVL-09 | Issue wraps onto two lines | Draw one segment per line | 3 | E |
| OVL-10 | Dark themes and coloured backgrounds | Underlines keep enough contrast; Card follows the site or system theme | 3 | E+M |
| OVL-11 | Site CSS leaking into Nib's UI, or Nib's into the site | All UI inside a Shadow DOM with an `all: initial` reset; no global styles injected | 1/3 | E |
| OVL-12 | z-index conflicts | Cards on top; underlines clipped to the field so they never float over other UI | 3 | E |
| OVL-13 | Clicking in the text must still place the caret | Overlay uses `pointer-events: none`; cards open from hit-testing, not overlay clicks | 3 | E |
| OVL-14 | Card near a screen edge or in a small window | Flip above or below; stay inside the viewport | 3 | E |
| OVL-15 | Keyboard-only use | `next-issue` focuses a card; Tab cycles; Enter applies; Esc returns focus and caret to the editor | 3 | E |
| OVL-16 | Hover card in a chat app where Enter sends | Hover cards never take focus, so Enter still sends | 3 | E+M |
| OVL-17 | 100+ issues or a very long document | Draw only visible underlines; keep layout cost bounded | 3 | E |
| OVL-18 | `prefers-reduced-motion` | No animation | 3 | E |
| OVL-19 | Badge collides with site buttons (send, emoji) | Pick a corner by collision check; per-site offset in quirks; can be hidden | 1/3 | E+M |
| OVL-20 | Field inside a fullscreen element | Put the overlay inside the fullscreen element | 3 | E |
| OVL-21 | Printing the page | Hide the overlay (`@media print`) | 3 | E |
| OVL-22 | Site CSS with `!important` that matches Nib's host element (`* { … }`, `html > * { … }`) | The host's inline styles are all `!important`, so it stays a fixed, zero-size layer that takes no clicks | 3 | E |

## APL — Applying edits safely

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| APL-01 | Text changed since the suggestion was made | Re-anchor; if not found, change nothing and show "Text changed — rechecking" | 1/3 | E |
| APL-02 | Textarea or input | `execCommand('insertText')` (undo-friendly). Fallback: native value setter plus an `input` event (React-controlled fields). Verify by reading back | 1 | E |
| APL-03 | Generic contenteditable | Select the range, then `insertText`. Then `beforeinput` with `insertReplacementText`. Then synthetic paste. Last: clipboard plus a "Press Ctrl+V" toast. Verify after each | 1/2 | E |
| APL-04 | Range crosses formatting (bold, link) | Shrink it to the minimal edit; if it still crosses, use paste (or the editor's replacement event) before typing; never lose formatting outside the edit | 2 | E |
| APL-05 | Range crosses an opaque island (mention, chip) | Don't offer the suggestion | 2 | U |
| APL-06 | Deletion (e.g. "the the") | Also remove one adjacent space; never leave double spaces | 2 | U+E |
| APL-07 | Sentence-start capitals, punctuation spacing | Keep the surrounding whitespace exactly | 2 | U |
| APL-08 | Multi-paragraph replacement (rewrite) | Paste strategy in rich editors, so paragraphs come out right; `\n` in textareas | 1 | E |
| APL-09 | After applying | Caret after the change; editor keeps focus; the site's own state (draft save, send button) updates because native events fired | 1 | E+M |
| APL-10 | Verification fails (read-back isn't what was expected) | Roll back with undo if the text changed; show an error toast; record a diagnostics event; never leave partial text | 1 | E |
| APL-11 | Replacement contains `@`, `:` or `#`, which can open site autocompletes | Apply with paste (or the editor's replacement event), never typed while another way works; verify no popup is left open | 2 | E+M |
| APL-12 | Field became read-only before you clicked Accept | Abort with a message | 2 | E |
| APL-13 | Editors that rebuild their DOM on every change (Draft.js, Slate) | Resolve ranges right before applying; never cache ranges across ticks | 2 | E |
| APL-14 | You undo (Ctrl+Z) or type in the field a moment after Replace or Accept, while Nib is still reading its edit back | Your input wins: an edit that had landed counts as applied, and nothing is tried again or rolled back over what you did (no second attempt that would put the text back and wipe your undo step) | 5 | E |

## RWR — Rewrite panel

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| RWR-01 | Scope | Selection in a field: only the selection. No selection: whole field minus quotes and signature. Selection outside fields: result with Copy only | 1 | E |
| RWR-02 | Streaming | Show "Thinking…" until the first token, then stream the text | 1 | E |
| RWR-03 | Cancel, Esc or closing the panel | Abort the request (no further cost); field untouched | 1 | E |
| RWR-04 | You edit the field while the panel is open | Before Replace, check the source text is unchanged; if it changed, ask "Replace anyway / Run again" | 1 | E |
| RWR-05 | Numbers, dates, money, URLs, emails or @mentions missing or changed in the output | Show warning chips; Replace is still allowed | 1 | U+E |
| RWR-06 | Output under 30% or over 300% of the input length (except in Expand modes) | Show a warning | 1 | U |
| RWR-07 | Model adds a preface, wrapping quotes or code fences | Strip them; "Show raw" shows the original output | 1 | U |
| RWR-08 | Input contains markdown or code (claude.ai prompts) | Keep code blocks verbatim (check after) | 1 | U+V |
| RWR-09 | Input isn't English | Keep the same language unless the custom instruction says otherwise | 1 | V |
| RWR-10 | Input longer than 20,000 characters | Ask you to select a part; never truncate silently | 1 | E |
| RWR-11 | Source has rich formatting (bold, lists, links) | Warn "Formatting will be simplified"; offer Replace or Copy | 1 | E |
| RWR-12 | Refusal or empty output | Show "Couldn't rewrite this text" with Retry; replace nothing | 1 | U+E |
| RWR-13 | Output cut off (`max_tokens`) | Mark it Incomplete; Replace off by default | 1 | U+E |
| RWR-14 | Hotkey with no field focused and no selection | Open in Scratchpad mode | 1 | E |
| RWR-15 | Page navigates or the field disappears while the panel is open | Close the panel; abort the request | 1 | E |
| RWR-16 | Several rewrites in a row | Each is a separate undo step; "Back to original" while the panel is open | 1 | E |
| RWR-17 | The panel opens with nothing it can run: text too long (RWR-10) or empty | Focus still moves into the panel (to Close), so Esc and Tab work from the keyboard; it is never left in the editor | 5 | E |
| RWR-18 | The button you pressed in the panel goes away or turns disabled: Retry or Cancel, a mode while its rewrite runs, Back to original | Focus stays in the panel, on the mode you chose, the first mode or Close; it never drops to the page, where a screen reader loses its place and Esc no longer reaches Nib | 5 | E |

## LLM — Model behaviour and quality

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| LLM-01 | Prompt injection in the checked text ("ignore previous instructions…"), or you're writing a prompt for an AI | Treat the text as data; output is schema-only; the eval includes injection cases | 3 | V |
| LLM-02 | Informal chat language | Casual sites report only clear errors | 3 | V |
| LLM-03 | Names, brands, technical terms, acronyms, dictionary words | Never flag them | 3 | V+U |
| LLM-04 | Dialect (US vs UK spelling) | Follow the setting consistently | 3 | V |
| LLM-05 | Different answers between runs | Cache per paragraph hash so underlines don't flicker; dismissed issues stay dismissed | 3 | U |
| LLM-06 | A "fix" that changes the meaning | Always show the reason; Fix all only for correctness with high confidence | 3 | V+E |
| LLM-07 | Invalid JSON despite structured outputs | zod fails → treat as no issues and record diagnostics; never crash | 3 | U |
| LLM-08 | `stop_reason: refusal` on a check | Return no suggestions for that batch; no retry loop | 3 | U |
| LLM-09 | Model ID retired or prices change | Model IDs are settings, prices are constants; the Test button validates the model ID | 0/4 | U |
| LLM-10 | Profanity or sensitive topics | Proofread normally; no moralising | 3 | V |
| LLM-11 | More than 15 issues in one paragraph | Keep the 15 most severe | 3 | U |

## NET — Network, API and cost

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| NET-01 | No API key yet | Onboarding prompt; features say "Add your API key" instead of failing silently | 0 | E |
| NET-02 | Invalid or revoked key (401) | Badge "!", link to options; stop live checks until fixed | 0 | U+E |
| NET-03 | Rate limited (429) | Respect `retry-after`; back off; no request storm | 1/3 | U |
| NET-04 | Overloaded or 5xx | Let the SDK retry; then fail quietly for checks and visibly for rewrites | 1 | U |
| NET-05 | Offline | No requests; Badge shows offline; resume on the `online` event | 0/3 | E |
| NET-06 | Timeout | Check: retry at the next pause. Rewrite: error with Retry | 1 | U |
| NET-07 | Budget cap reached | Pause live checks, Badge shows "budget"; rewrite asks for confirmation, or is blocked if hard stop is on | 1/4 | U+E |
| NET-08 | Billing problem on the Anthropic account | "Check your Anthropic Console billing" | 0 | U |
| NET-09 | Request too large | Split and retry; otherwise a clear error | 3 | U |
| NET-10 | Day or month boundary | Budget rolls over by your local date | 4 | U |
| NET-11 | Proxy, VPN or firewall blocks `api.anthropic.com` | Clear connection error with a hint | 0 | U |
| NET-12 | Monthly cap reached (the day's cap is not) | Badge says this month's budget is used up and live checks wait until the 1st, not "until tomorrow"; the budget error offers Options → Budget | 5 | U+E |

## EXT — Browser extension platform

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| EXT-01 | Chrome stops the idle service worker | Keep no important state in globals; Ports keep streams alive; rehydrate from storage | 1 | E |
| EXT-02 | Nib updated or reloaded while tabs are open | Old content scripts detect the invalidated context and remove their UI silently; re-inject into open enabled tabs on install/update | 1 | E |
| EXT-03 | Browser restart | Registrations and settings survive; caches are cleared | 1 | E |
| EXT-04 | Site permission removed in `chrome://extensions` | Update the registry; show the site as disabled | 1/4 | E |
| EXT-05 | Incognito | Off by default; if you allow it, same allowlist and no persistent cache | 4 | U+M |
| EXT-06 | Several Chrome profiles | Separate installs; copy settings with export/import | 4 | M |
| EXT-07 | `chrome://` pages, the Web Store, the PDF viewer, `view-source:` | Content scripts can't run; the popup says "Not available on this page" | 1 | M |
| EXT-08 | The unpacked folder is moved or deleted | Nib stops working; USAGE.md warns to keep the folder in one place | 1 | Docs |
| EXT-09 | Developer-mode notice in Chrome | Expected; USAGE.md explains it | 1 | Docs |
| EXT-10 | Hotkey conflicts with a site or the OS | Rebind at `chrome://extensions/shortcuts`; options page links there | 1/4 | M |
| EXT-11 | Storage quota | Stay within the default `storage.local` limit; compact usage stats monthly | 4 | U |
| EXT-12 | Settings schema upgrade | Migrations run on startup; never wipe the dictionary | 0/4 | U |
| EXT-13 | Chrome won't assign a default hotkey because it is one of Chrome's own (Alt+Shift+N in Chrome 158) | Default keys Chrome leaves free (next underline is Alt+Shift+J); a test checks Chrome assigns every one. Options lists each hotkey as Chrome has it, "Not set" otherwise, with the link to choose one | 4 | E |

## PRV — Privacy and security

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| PRV-01 | Site not enabled | Read no text and make no request unless you act (hotkey, context menu, Scratchpad) | 1 | E |
| PRV-02 | Sensitive fields (FLD-03/04) on an enabled site | Never read them | 1 | E |
| PRV-03 | API key | Never in content scripts, pages, logs or default exports | 0 | U+E |
| PRV-04 | Storage and logs | No raw text on disk; diagnostics hold lengths, timings and codes only | 0/4/5 | U+E |
| PRV-05 | Model output | Render as text only (`textContent`) | 1 | Lint+E |
| PRV-06 | Messages from the page (`window.postMessage`) | Ignore them; validate runtime messages and check the sender | 0 | U |
| PRV-07 | Trusted Types or strict CSP pages (Gmail, GitHub) | No `innerHTML`; use constructable stylesheets; pass on the strict fixture | 2 | E |
| PRV-08 | What is sent to Anthropic | Only the paragraphs being checked, plus dictionary and style profile; documented in USAGE.md | 4 | U+Docs |
| PRV-09 | Shared computer | USAGE.md explains where the key is stored; recommend a Console spend limit and revoking the key if needed | 4 | U+Docs |
| PRV-10 | A content script reports a diagnostics event (`diag.event`) | Only what Nib's content scripts send: the event `diag`, a kind from a fixed list (how an edit was applied, Fix all) and the fields `ok`, `count` and `chars`. Any other event name, kind or field is refused, so neither page text nor a forged event ("key saved") reaches the log | 5 | U |

## SITE — Site-specific behaviour (confirm in Phase 2, re-check in Phase 5)

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| SITE-GM-01 | Gmail: new email, reply, inline reply, pop-out window | Work in all of them | 1/3 | M |
| SITE-GM-02 | Gmail: quoted text and signature | Exclude them (TXT-13) | 2 | M |
| SITE-GM-03 | Gmail: Smart Compose grey suggestions | Exclude the ghost text; Tab-to-accept still works | 2 | M |
| SITE-GM-04 | Gmail: draft autosave | Autosave triggers after Nib edits | 1 | M |
| SITE-GM-05 | Gmail: plain-text mode | Work normally | 2 | M |
| SITE-OL-01 | Outlook web: compose and reply; reply history | Work; exclude the history | 2 | M |
| SITE-CL-01 | claude.ai: Enter sends, Shift+Enter adds a line | Unchanged even while a hover card shows | 1/3 | M |
| SITE-CL-02 | claude.ai: markdown, code and XML tags in prompts | Not "fixed" (TXT-11) | 3 | M+V |
| SITE-CL-03 | claude.ai: attached files and chips | Opaque (FLD-16) | 2 | M |
| SITE-CL-04 | claude.ai: input cleared after sending | Underlines cleared (TIM-09) | 3 | M |
| SITE-CL-05 | claude.ai: editing an earlier message | Works as a separate field | 3 | M |
| SITE-GPT-01 | ChatGPT | Same expectations as SITE-CL-01 to 05 | 3 | M |
| SITE-LI-01 | LinkedIn: post composer (modal) and comments; @mentions | Work; mentions are opaque | 3 | M |
| SITE-SL-01 | Slack web: message box, threads, editing a message; `:` emoji autocomplete | Work; fixes don't trigger autocomplete | 3 | M |
| SITE-WA-01 | WhatsApp Web (Lexical): Enter sends; emoji images | Work; emoji are opaque | 3 | M |
| SITE-GH-01 | GitHub: comment textareas with markdown; Preview tab | Work; code fences masked | 3 | M |
| SITE-X-01 | X (Draft.js) | Apply through paste; verify | 2/3 | M |

## LTE — LanguageTool engine (Phase 6c)

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| LTE-01 | No API key, engine LanguageTool | Live checks work fully (underlines, cards, Fix all, Dismiss, dictionary); the Badge never says "Add your API key" and the toolbar shows no "!"; the Claude engine gets no request; the rewrite panel says plainly that rewrites use Claude and need a key | 6c | U+E |
| LTE-02 | The LanguageTool server isn't running (connection refused) | `LT_UNREACHABLE`: the Badge shows "!" with the message and **Checking engine** (Options); the next pause tries again | 6c | U+E |
| LTE-03 | Wrong address: something answers, but there is no LanguageTool API there (404, 405) | `LT_BAD_URL`, with the same way out | 6c | U+E |
| LTE-04 | A reply that isn't LanguageTool's (a web page, other JSON, a shape that fails validation) | `LT_BAD_RESPONSE`; nothing is underlined and nothing from it is cached | 6c | U+E |
| LTE-05 | The server takes too long (starting, overloaded) | `LT_TIMEOUT` after 10 s; the next pause tries again | 6c | U+E |
| LTE-06 | The server answers with an error (400, 5xx, 413) or its own limit (429) | `LT_SERVER_ERROR`; 429 is `RATE_LIMITED`, with the queue's back-off (NET-03) | 6c | U |
| LTE-07 | Chrome's access to the server's address is missing or was removed in `chrome://extensions` | `LT_NO_ACCESS`: no request is sent; Options offers **Allow access** | 6c | U+E |
| LTE-08 | Access to the server | Asked from Options when you turn LanguageTool or hybrid on, or change the address, never at install; refused → the engine doesn't change. Turning the engine off gives it back, unless an enabled site on the same host uses it; turning that site off keeps it while the engine needs it | 6c | U+E |
| LTE-09 | The address typed in another form (`localhost:8081`, a trailing `/`, `/v2`, `/v2/check`) | Normalised to the server's base. Refused: anything that isn't http(s), a user name or password, a query or fragment. Plain http only for this computer (`localhost`, `127.x.x.x`, `[::1]`); another computer needs https | 6c | U |
| LTE-10 | Mapping a match | `original` is the text at LanguageTool's offsets (UTF-16, as in JavaScript: emoji and combining marks stay whole), context is copied from the text, at most 3 fixes, the message without LanguageTool's `<suggestion>` markup, a Nib category and confidence | 6c | U |
| LTE-11 | Dialect | `en-US`, `en-GB`, `en-AU`, `en-CA` are sent as they are; `en-IN` as `en-GB` (LanguageTool has no Indian English) | 6c | U |
| LTE-12 | Formality | Casual: only clear spelling, grammar and punctuation (style, typography and redundancy rules off). Formal: LanguageTool's picky level | 6c | U+V |
| LTE-13 | LanguageTool calls a name, brand or acronym a misspelling | Spelling matches on capitalised words inside a sentence, all-caps words and words with inner capitals or digits are dropped; the dictionary covers the rest (LLM-03, TXT-21) | 6c | U+V |
| LTE-14 | Non-English or romanised non-English text (TXT-15) | LanguageTool detects another language, or most words are unknown to it: no issues for that paragraph | 6c | U+V |
| LTE-15 | A long paragraph split in parts (TXT-16) | The text before a part is sent with it so sentences read right; matches inside that text are dropped | 6c | U |
| LTE-16 | Hybrid | Correctness from LanguageTool, word choice, clarity and tone from Claude; each engine's other issues are dropped, overlaps resolved as usual. Without a usable key, at a budget cap or offline, Claude's half is skipped and LanguageTool's issues still show; Claude's half failing (busy, rate limit) leaves them too, and only its code is logged. LanguageTool failing fails the check with its error; Claude's answer is kept in the cache, so it isn't paid for twice | 6c | U+E |
| LTE-17 | Cost | LanguageTool checks cost $0: the usage dashboard lists them under LanguageTool at $0; they never count toward a cap, and at a cap LanguageTool keeps checking | 6c | U+E |
| LTE-18 | Offline | A server on this computer keeps checking (no offline gate); a server on another computer, or Claude, waits for the connection (NET-05) | 6c | U |
| LTE-19 | Settings version 3 | The migration adds the engine (Claude) and the default address and keeps everything else (EXT-12); an imported older file gets them too; export carries them | 6c | U |
| LTE-20 | Privacy | Only the background calls the server; content scripts never get its address; diagnostics name the engine and whether the server is on this computer, never the address; nothing LanguageTool checked reaches storage or logs | 6c | U+E |
| LTE-21 | You switch engines or change the address while pages are open | The next check uses the new engine (USR-06); answers are cached per engine and address, so switching back costs nothing | 6c | U+E |
| LTE-22 | Casual chat: LanguageTool's spell checker offers a fix that only changes letter case ("omg" → "OMG", "tbh" → "TBH", "mondays" → "Mondays"). Found by the 6c.9 eval | On a casual site, no underline: case is left to you there, as LanguageTool's casing rules are off (LTE-12). Neutral and formal still show it | 6c | U+V |
| LTE-23 | LanguageTool offers a fix that only adds or removes accents ("cafe" → "café", "Reykjavik" → "Reykjavík"). Found by the 6c.9 eval | No underline at any formality: both spellings are English | 6c | U+V |
| LTE-24 | A name after a title: "Dr. Oyelaran", "Mr. Wójcik" (the title's period isn't the end of a sentence). Found by the 6c.9 eval | The name is treated as one inside a sentence (LTE-13): no spelling underline | 6c | U+V |

## FFX — Firefox (Phase 6a)

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| FFX-01 | Firefox has no `storage.setAccessLevel`: content scripts can read `storage.local` | Keep the API key out of `storage.local` in Firefox: the background stores it in the extension's own IndexedDB, which content scripts can't open; a key found in `storage.local` moves there and is removed. A content script finds no key anywhere it can reach (PRV-03) | 6a | U+EF |
| FFX-02 | Firefox stops the event page after about 30 idle seconds, or you press "Terminate background script" in about:debugging | Same as EXT-01: listeners wake it, settings, the key and the cache come back from storage; the next check works; a running rewrite keeps it awake with its keepalive; stopped mid-rewrite, the panel shows "Connection lost." with Retry (TIM-13) | 6a | U+EF+M |
| FFX-03 | Firefox honours `permissions.request` only inside a click, before any `await` | Every access request is the first thing its click does: Options (Sites, presets, import, engine, Test connection, Allow access) and the popup. Presets you untick are turned off after the prompt, not before. Firefox may close the popup when its prompt opens: the popup tells the background first, and the background turns that site on once access to it is given (within 5 minutes) | 6a | U+EF+M |
| FFX-04 | You change Nib's site access in about:addons → Permissions or the extensions panel | Removing a site's access works as EXT-04 (the site shows as off, its script is unregistered). Granting access there, even to all websites, turns nothing on: Nib reads only the sites you enabled in Nib (PRV-01) | 6a | U+EF |
| FFX-05 | Firefox has no `chrome://extensions/shortcuts` | Options → Keyboard shortcuts lists Firefox's keys and opens about:addons' "Manage Extension Shortcuts" (`commands.openShortcutSettings`); Firefox assigns every default key (EXT-13) | 6a | U+EF+M |
| FFX-06 | The toolbar popup from a hotkey (a restricted page, or `toggle-site` on a site Nib isn't on). Before Firefox 149, `action.openPopup` needs to run straight from a user action | Try it; if Firefox refuses, nothing else happens and nothing breaks (as when Chrome refuses) | 6a | U+M |
| FFX-07 | Firefox content scripts see the page through Xray wrappers; adopting a constructed stylesheet into a shadow root can fail there | Nib's layer checks that its sheet took; if not, its styles go in as a `<style>` inside its own closed shadow root. Cards, the Badge and the panel are styled on every fixture, the strict-CSP one included (PRV-07) | 6a | U+EF |
| FFX-08 | Pages where Firefox runs no extension: `about:` pages, addons.mozilla.org and Mozilla's other restricted domains, reader view, `view-source:`, the PDF viewer, other extensions' pages | The popup says "Not available on this page" and offers the Scratchpad (EXT-07); the hotkey and the menu change nothing there | 6a | U+M |
| FFX-09 | Firefox's default MV3 policy for extension pages includes `upgrade-insecure-requests`, which would turn `http://localhost:8081` into https | Nib sets its own policy, `script-src 'self'`, without it: a LanguageTool server on this computer is reachable over plain http (PLAN 3.10 rule 11 still allows http only for this computer); `verify:build` checks the policy | 6a | EF |
| FFX-10 | Installing in Firefox | An unsigned build loads only as a temporary add-on (gone when Firefox restarts); the signed unlisted `.xpi` installs for good; the gecko ID never changes, so a newer signed version installs over it; at install Firefox shows that Nib sends website content and personal communications | 6a | EF+M+Docs |
| FFX-11 | The browser's name in Nib's text | "Firefox" in the Firefox build wherever the text names the browser (access prompts, the spellcheck option, the shortcuts list, the popup's limits); Chrome's text unchanged. Diagnostics give Firefox's version | 6a | U+EF |
| FFX-12 | Private windows | Off until you allow Nib in private windows (about:addons → Run in Private Windows); then as EXT-05: the same sites, caches in memory only | 6a | M |
| FFX-13 | The Applier's events (`beforeinput`, a synthetic paste with its `DataTransfer`) cross from Nib's content script into the page in Firefox | Every editor fixture applies a fix and a rewrite, verified by read-back, and Ctrl+Z restores (APL-*) | 6a | EF |
| FFX-14 | A library probes whether `eval` works: zod tries `new Function('')` when it builds an object schema. Extension pages forbid eval, and Firefox reports each refused probe as a CSP error from Nib, though zod catches it | Nothing in Nib evaluates code, not even to probe: zod runs `jitless` (`src/shared/zod.ts`, the only place that imports zod), so the probe never runs and Firefox reports no error from Nib's scripts | 6a | U+EF |

## CLP — Google Docs and other canvas editors: the clipboard workflow (Phase 6d)

A canvas page is one Nib can't read: Google Docs, Sheets, Slides and Drawings, and Figma (`pageSupport` → `canvas`). The E2E uses a canvas-editor fixture served at a Google Docs address.

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| CLP-01 | You press the hotkey (or "Rewrite with Nib") on a canvas page, a site you haven't turned on | Inject the content script one time into the top frame (`activeTab`) and open the clipboard panel there: focus in the paste box, the first step said ("Copy your text in your document (Ctrl+C), then press Ctrl+V here."); nothing read from the page, no request | 6d | U+E+EF |
| CLP-02 | A canvas page draws its text on a `<canvas>` and takes keys in a hidden frame | Read nothing there: no field watcher, no selection, no Badge, no live checks, no look for another checker; never edit it (the Applier doesn't run). Only the clipboard panel, in Nib's own layer | 6d | U+E |
| CLP-03 | You press Ctrl+V in the panel | The text shows in the box, where you can edit it; nothing is sent; the panel says "Choose how to rewrite it."; only a mode sends the text, in one rewrite request that streams as RWR-02 | 6d | U+E+EF |
| CLP-04 | The clipboard holds no text (an image, nothing) or only spaces | The modes stay off; the panel says your clipboard had no text and to copy it in your document first | 6d | U+E |
| CLP-05 | The pasted text is over 20,000 characters (RWR-10) | Say so, and to copy a part of up to 20,000 characters and paste it; the box keeps the text; nothing is sent | 6d | U+E |
| CLP-06 | You press **Copy** | The rewrite goes to the clipboard; the panel closes; focus goes back to where it was in your document, so its selection is kept; a note says "Copied. Press Ctrl+V in your document." Ctrl+V there replaces the selection with the rewrite | 6d | E+EF |
| CLP-07 | The browser refuses to copy | The panel stays open and says "Couldn't copy. Select the text and copy it."; nothing else changes | 6d | U |
| CLP-08 | You press the hotkey while the panel is open, then again | The first press closes it (a running rewrite is cancelled, focus goes back to your document); the next opens a fresh, empty panel: the earlier text isn't kept (USR-07) | 6d | E+EF |
| CLP-09 | The text you paste and the rewrite | Never stored or logged: not in storage, caches or diagnostics, which hold the command and lengths only; the profile scan finds neither (PRV-04) | 6d | E+EF |
| CLP-10 | Keys, paste, copy and typing in the panel | Never reach the page: a canvas editor's own handlers for paste, copy, cut, input and keys don't see them, so it doesn't paste or act twice | 6d | U+E+EF |
| CLP-11 | A Mac | The steps say Cmd+C and Cmd+V; elsewhere Ctrl+C and Ctrl+V | 6d | U |
| CLP-12 | Google Docs (or Figma) is one of your sites | Still nothing read on its canvas pages: the top frame runs only the clipboard panel, its frames (Docs' hidden text-input frame, which a script builds with `document.open()` and so has the page's own address) run nothing; no check request, no Badge. Its other pages (the Docs file list, Forms) work as any site | 6d | U+E |
| CLP-13 | The browser refuses the injection (no `activeTab`, a page it guards) | Open the popup instead, as on pages Nib can't run on (EXT-07; in Firefox, FFX-06) | 6d | U |
| CLP-14 | The rewrite was cut off (RWR-13) | **Copy** stays off until you tick "Allow Copy anyway": pasting a cut-off text over your selection would lose the rest of it | 6d | U+E |
| CLP-15 | You open the popup on a canvas page | It says how: copy in your document, press your hotkey (as you have it set, or "set one" with the link), paste into Nib's panel; the Scratchpad still works | 6d | E |
| CLP-16 | Reading the clipboard | Nib never reads it: no `clipboardRead` or `clipboardWrite` permission, and no `readText`, `clipboard.read` or `execCommand('paste')` in any bundle of either build (`verify:build`). Text comes in only through a paste you make | 6d | U |
| CLP-17 | Esc or Close at any step | A running rewrite is cancelled (RWR-03); nothing is copied; focus goes back to your document | 6d | E |
| CLP-18 | Another canvas editor, one Nib doesn't know | The hotkey finds no field and opens the in-page Scratchpad, with the same steps and **Copy**: it closes the panel, puts focus back and says to press Ctrl+V | 6d | U+E |
| CLP-19 | No API key | Before you paste, the panel says rewrites use Claude and need your key, with **Add your key** (LTE-01); a mode sends nothing and shows the key error | 6d | E |
| CLP-20 | Google Docs (or Figma) embedded in another site's page, in a frame | Nib runs nothing in that frame; the hotkey opens the in-page Scratchpad in the page around it (CLP-18) | 6d | U |

## DSK — The desktop helper: any desktop app, through the extension (Phase 6b)

The helper (`helper/`, Go) owns the hotkey, the clipboard and the menu; the extension does the rewrite. **G** = a Go test in `helper/` (it runs on the Linux, Windows and macOS runners; tests of a system's own layer run only on that system's runner). **ED** = the desktop E2E (`tests/e2e-desktop`: the extension's E2E build, the real bridge, a scripted tray, MockEngine).

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| DSK-01 | You select text in a desktop app (Notepad, TextEdit, Word, Slack, the Claude app) and press the helper's hotkey | Copy the selection, show the mode menu at the pointer, rewrite it through the extension (same prompts and settings), paste the rewrite over the selection, put your clipboard back | 6b | G+ED+M |
| DSK-02 | The hotkey is taken: another app registered it (Windows), holds it exclusively, or it is a macOS system shortcut | Keep running without it; say which hotkey is taken in the tray menu and in Options, with **Change hotkey…**; never take it from the other app | 6b | G+M |
| DSK-03 | A hotkey you type is not valid: no modifier, an unknown key, Esc, F12 on Windows, a Win-key shortcut | Refuse it and say why; keep the hotkey you had | 6b | G |
| DSK-04 | You cancel while the rewrite runs: Cancel in the progress window, Esc, or the hotkey again | Stop the request in the extension (nothing more is billed, RWR-03), paste nothing; your clipboard is as it was | 6b | G+ED |
| DSK-05 | You press the hotkey while the helper's own menu or a dialog is open | Close the menu (that is a cancel); never start a second flow | 6b | G |
| DSK-06 | Nothing is selected: Ctrl+C changes nothing within 1.5 s, or copies only spaces | Say "Select some text first"; nothing sent; your clipboard unchanged | 6b | G |
| DSK-07 | The selection is longer than 20,000 characters | Say how long it is and to select a part; send nothing (the extension refuses it too, RWR-10) | 6b | G+ED |
| DSK-08 | The clipboard held something before: text, rich text, an image, files | Put it back in every format the system gives, right after the copy and again after the paste | 6b | G+M |
| DSK-09 | The selection has formatting (bold in Word, a list in Slack) | Rewrite the plain text and paste plain text; USAGE says the rewritten part loses its formatting | 6b | M |
| DSK-10 | Another program has the clipboard open | Try again for up to 1 s; then say the clipboard is busy; never leave it empty | 6b | G |
| DSK-11 | Clipboard history (Windows Win+V, the cloud clipboard, macOS clipboard managers) | Mark the helper's own writes (the rewrite and the clipboard it puts back) so history and sync leave them out; the app's own copy of your selection is outside the helper's control, and USAGE says so | 6b | G+M |
| DSK-12 | You still hold the hotkey's modifier keys when the helper sends Ctrl+C | Wait until they are released (up to 1 s), so the app gets a plain Ctrl+C, not Ctrl+Alt+C | 6b | G |
| DSK-13 | The app reads the rewrite from the clipboard (the paste happened) | The helper sees the read (delayed rendering, a data provider), then puts your clipboard back | 6b | G+M |
| DSK-14 | The app doesn't read the clipboard within 2 s of Ctrl+V (read-only field, an app that ignores injected keys) | Leave the rewrite on the clipboard and say "Press Ctrl+V to paste it"; nothing is lost | 6b | G |
| DSK-15 | You switch to another window or app while the rewrite runs, or close it | Paste nowhere: put the rewrite on the clipboard and say so | 6b | G |
| DSK-16 | The rewrite is the same as your text | Say "No changes needed"; paste nothing | 6b | G+ED |
| DSK-17 | The rewrite was cut off (`max_tokens`, RWR-13) | Ask before pasting ("Paste anyway" or "Copy instead"); paste nothing if you cancel | 6b | G+ED |
| DSK-18 | The review found a warning (facts, length, code) | Paste, then show the warning in the panel's words | 6b | G+ED |
| DSK-19 | No API key in the extension | Say "Add your API key to start using Nib." with **Open settings**, which opens Options at the key in the browser | 6b | G+ED |
| DSK-20 | The budget cap is reached: hard stop on, or off | Hard stop: say so with **Open settings** (Budget). Off: ask "Rewrite anyway?" and send the confirmation (NET-07) | 6b | G+ED |
| DSK-21 | The computer is offline | Say "You're offline…"; send nothing; paste nothing | 6b | ED |
| DSK-22 | The API fails (bad key, rate limit, refusal, time-out) | Show the extension's message for the code; paste nothing; your clipboard is as it was | 6b | U+ED |
| DSK-23 | Any rewrite through the helper | The same prompts, mode, model, effort, dialect and style profile as the panel; usage recorded as a rewrite; one runner for both | 6b | U+ED |
| DSK-24 | Custom… | Ask for an instruction; empty or cancelled sends nothing | 6b | G+ED |
| DSK-25 | No browser with Nib is connected (the browser is closed, or the helper is off in Options) | Say "Open Chrome (or Firefox) with Nib, then press the hotkey again"; touch neither keys nor the clipboard | 6b | G |
| DSK-26 | The browser runs but the tray doesn't (you quit it, or it isn't started at login) | The bridge stays and retries every 2 to 10 s; Options says the helper isn't running; it connects within seconds once started. A tray that went without the system reporting the close (seen on Windows) is noticed after 15 s without its keepalive | 6b | G+ED |
| DSK-27 | The helper isn't set up (no host manifest) | Options says how to set it up, with your ID; retries only when something wakes Nib or you click **Check again**, never in a loop | 6b | U |
| DSK-28 | The host manifest doesn't allow this Nib (another ID, or Chrome says "forbidden") | Options says to run **Set up** again with the ID it shows | 6b | U |
| DSK-29 | The connection drops during a rewrite (the browser closes, the bridge stops) | The helper says the connection was lost and pastes nothing; the extension aborts the request when the port closes, and doesn't report Chrome's own "The browser is shutting down" as an error. A bridge that goes silent (no keepalive for 15 s) counts as gone | 6b | G+ED |
| DSK-30 | The background would stop when idle (Chrome's worker, Firefox's event page) | The open native port keeps it; an unexpected disconnect reconnects with backoff (1 s up to 30 s, then waits for the next wake) | 6b | U+ED |
| DSK-31 | Two browsers or profiles with Nib are connected | The tray uses the one that connected last; when it goes, the other | 6b | G |
| DSK-32 | The helper and the extension speak different protocol versions | Neither rewrites; the tray and Options say which one to update | 6b | G+U |
| DSK-33 | A malformed, unknown or oversized message, on either side | Dropped (or the connection closed), never a crash; nothing over 1 MB goes to the browser | 6b | G+U |
| DSK-34 | Turning the helper on and off in Options | On: the click asks for `nativeMessaging` first, then connects. Off: disconnects and gives the permission back. Off by default; never asked at install | 6b | U+M |
| DSK-35 | You start the tray a second time | The second one says the helper is already running and quits | 6b | G |
| DSK-36 | A password field has focus, or macOS secure input is on | Read nothing, send no keys; say why | 6b | G+M |
| DSK-37 | Windows: the app runs as administrator and the helper doesn't | Send no keys (Windows would drop them silently); say why | 6b | G+M |
| DSK-38 | macOS: the helper hasn't got the Accessibility permission | Send no keys; say so and offer to open System Settings | 6b | G+M |
| DSK-39 | After any rewrite through the helper | No text on disk: not in the helper's config (hotkey and IDs only), not in a log (it keeps none), not in the browser profile (profile scan); the extension's diagnostics hold lengths and codes only | 6b | G+ED |
| DSK-40 | Another user on the computer, or a program running as another user | Can't reach the tray: its socket's folder is your user's only (0700, `%LOCALAPPDATA%`), and on macOS and Linux the tray checks the peer's user ID | 6b | G |
| DSK-41 | Where the native port lives | Only the background calls `connectNative` (`verify:build`); content scripts can't use native messaging; the manifest adds only the optional `nativeMessaging` | 6b | U |
| DSK-42 | The selected text holds instructions for the model, or markup | Treated as data like page text (rule 8); the rewrite is pasted as plain text, never run | 6b | U |
| DSK-43 | Set up and Remove (tray menu or command line) | Write the host manifests for the browsers found (Windows: files and `HKCU` keys; macOS: JSON files) and the login item, for your user only; Remove takes all of it away | 6b | G |
| DSK-44 | You move or update the helper | `status` and Options say to run Set up again; on macOS, Accessibility must be given again after an update (USAGE) | 6b | M |
| DSK-45 | Nib's unpacked ID changes (you loaded it from another folder) | Options shows the new ID; Set up again with it | 6b | G+U+M |
| DSK-46 | The helper runs from a place that goes away: on macOS opened from Downloads before it was moved (App Translocation runs a temporary copy), on Windows opened inside the zip (the temporary folder) | Set up refuses and says where to put it (Applications; a folder that stays, such as `%LOCALAPPDATA%\Programs\Nib`); nothing is written | 6b | G |

## USR — How you use it

| ID | Situation | Nib must… | Phase | Test |
|---|---|---|---|---|
| USR-01 | You ignore the underlines | No nagging; no popups unless you hover or click | 3 | E |
| USR-02 | You dismiss the same suggestion again and again | Keep it dismissed for that context for 30 days; offer "Turn off this type" | 3/4 | U+E |
| USR-03 | You add a word to the dictionary | Remove its underlines at once in every open field | 3/4 | E |
| USR-04 | You turn a site off while typing | Remove underlines at once; cancel requests | 1 | E |
| USR-05 | Pause for 1 hour | Resume automatically (timestamp checked before every check) | 1/3 | U |
| USR-06 | You change settings while pages are open | Apply live (`storage.onChanged`); clear the cache when relevant settings change | 4 | E |
| USR-07 | You press the hotkey twice | Toggle the panel; never open two | 1 | E |
| USR-08 | Selection spans several fields or non-editable text | Follow RWR-01 | 1 | E |
| USR-09 | You copy text that has underlines | Copy clean text (the overlay isn't part of the selection) | 3 | E |
| USR-10 | Screen reader use | Leave the editor's semantics unchanged; Card has ARIA labels | 3/5 | E+M |
