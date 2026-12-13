# Using Nib

> This guide describes Nib v1.4. Nib runs in Chrome and other Chromium browsers, and in Firefox (section 14). The optional Nib Helper brings its rewrite to any app on your Windows or macOS computer (section 15). It rewrites text on any site (hotkey, the Badge, or right-click → **Rewrite with Nib**), in Google Docs, Sheets and Slides too with one hotkey and one paste (section 4), and, on sites you turned on, checks as you write, with cards, **Fix all**, a dictionary and a style profile. A first run walks you through the key, your sites and your budget. Live checks can also run on a free LanguageTool server on your own computer, with no API key (section 8). Options also holds your sites, the writing and checking settings, the checking engine, a daily and a monthly budget, usage by month, model and day, diagnostics for bug reports, keyboard shortcuts and settings export and import. What changed in each version is in [`CHANGELOG.md`](../CHANGELOG.md).

## 1. What you need (one time)

| Item | Why | Where |
|---|---|---|
| Chrome, Edge, Brave or Arc; or Firefox 142 or newer | Nib is a Chromium extension, and a Firefox add-on (section 14) | Already installed |
| Git | To download and update Nib (not needed with a ready build, section 2) | git-scm.com |
| Node.js LTS (24.x) | To build Nib (not needed with a ready build, section 2) | nodejs.org |
| An Anthropic Console account with an API key | Nib calls Claude with **your** key. API billing is separate from a claude.ai subscription. Live checks can run without one on LanguageTool (section 8); rewrites always need it | platform.claude.com → API keys |
| Optional: Docker | To run a free LanguageTool server for live checks (section 8) | docker.com → Docker Desktop |
| Optional: Nib Helper (Windows 10 1803+ or 11, macOS 12+) | To rewrite text in any app on your computer, not only in the browser (section 15) | A run of Nib's **Build** workflow on GitHub, or build it (section 15) |
| A monthly spend limit in the Console | A safety net beyond Nib's own budget cap | Console → Billing / Limits |

## 2. Install

1. Choose a folder that won't move, for example `~/Apps`, then download and build Nib there:

```bash
git clone https://github.com/<you>/nib.git ~/Apps/nib
```

```bash
cd ~/Apps/nib && npm ci && npm run build
```

2. Open `chrome://extensions` (Edge: `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and select `~/Apps/nib/.output/chrome-mv3`.
4. Pin Nib to the toolbar (puzzle icon → pin).

> Keep the folder where it is. Chrome loads Nib from that folder, so moving or deleting it breaks Nib. Chrome may sometimes show a notice about developer-mode extensions; that's expected.

**A ready build, without Git or Node.js.** Instead of step 1, take Nib from a run of its **Build** workflow on GitHub (there are no GitHub releases):

1. Signed in to GitHub, open Nib's repository → **Actions** → **Build** → **Run workflow**, keep **Ref** `main` and click **Run workflow**. `docs/TESTING.md` section 9 also lists a finished run for each version.
2. When the run is done (a few minutes), open it and download **nib-1.4.1-chrome** under **Artifacts**. GitHub zips each artifact: unzip the download, then unzip the `nib-1.4.1-chrome.zip` inside it into a folder that won't move, for example `~/Apps/nib-chrome`.
3. Go on with step 2 above, and in step 3 select that folder (the one that holds `manifest.json`).

A run keeps its files for 90 days; after that, run the workflow again. Updating is in section 9.

**Firefox:** see section 14. The rest of this guide holds for Firefox too; where Firefox differs, section 14 says so.

## 3. First run (about 2 minutes)

Nib opens **Welcome to Nib** in Options. Every step can be skipped; until you finish, Options offers it again.

1. Paste your API key and click **Test**. You should see ✓ (the key is then saved). Until a working key is saved, the toolbar icon shows a red **!**.
2. Tick the sites for live checking: Gmail, claude.ai, ChatGPT, LinkedIn, Slack, WhatsApp Web, Outlook, GitHub. Chrome asks once for access to them. You can change this any time in Options → **Sites**.
3. Set your budget (defaults: $1 per day, $10 per month).
4. Try everything on the **practice page**. It has a one-line box, a text box and a rich text box full of mistakes, and **Start over** puts them back. You can open it again from the popup or Options → **Keyboard shortcuts** → **Try it on the practice page**.
5. Optional, in Options: add words Nib should never flag (names, company and tech terms) under **Dictionary**, and a short style profile under **Your writing**, e.g. "Friendly but professional. Short sentences. British spelling."

<img src="screenshots/first-run-key.png" width="680" alt="Welcome to Nib, step 1 of 4: the API key field, the Test and Remove saved key buttons, and the green note: Your key works and is saved.">

<img src="screenshots/first-run-sites.png" width="680" alt="Step 2 of 4, where Nib checks as you type: checkboxes for Gmail, Outlook, LinkedIn, claude.ai, ChatGPT, Slack, WhatsApp Web and GitHub, each with its formality">

## 4. Everyday use

| You're… | What happens | What you do |
|---|---|---|
| Writing an email in Gmail | After you pause, mistakes are underlined: red = spelling and grammar, blue = clarity, violet = tone | Hover → **Accept**. Before sending, press `Ctrl+Shift+Space` → **Polish** → review → **Replace** |
| Replying in Gmail | The quoted email and your signature are never checked or rewritten | Same as above |
| Writing a prompt on claude.ai or ChatGPT | Casual mode: only clear mistakes. Code, markdown and tags are left alone. Enter still sends, and the underlines go with the message | Fix what's underlined; send as usual |
| Posting on LinkedIn | Formal mode: also clarity and tone suggestions | `Ctrl+Shift+Space` → **Professional** or **Concise** |
| Chatting on Slack or WhatsApp | Casual mode, so no nagging about informal style | Accept what you like |
| On any other website | No live checking (privacy) | Select text or click into the box → `Ctrl+Shift+Space`. Or popup → **Enable on this site** |
| In Google Docs, Sheets or Slides | Nib can't read them (they draw their text), and reads nothing there, even if you turned the site on | Select your text and press `Ctrl+C` → `Ctrl+Shift+Space` → `Ctrl+V` in Nib's panel → **Polish** → **Copy** → `Ctrl+V` in your document (below) |
| In Figma, or another editor that draws its own text | The same: Nib can't read it | The same steps. In an editor Nib doesn't know, the hotkey opens the **Scratchpad** on the page, which works the same way |
| In a desktop app (Word, Slack, the Claude app) | Nib itself runs in the browser; Nib Helper reaches the rest (section 15) | Select the text → `Ctrl+Alt+Space` (macOS: `Ctrl+Shift+Space`) → **Polish**: the rewrite replaces it. Without the helper: copy the text → Nib popup → **Scratchpad** → rewrite → **Copy** → paste back |

The pictures in this guide are the real extension, taken by `tests/e2e/usage-shots.spec.ts` with Nib's test engine on a demo email page (`mail.nib.test`), so the suggestions and the rewrite in them are examples.

<img src="screenshots/live-underlines.png" width="720" alt="An email being written. Red underlines under has, realy and a invite, violet under kind of a mess, blue under in order to, and the Badge in the corner of the box showing 5">

**Rewrite:** press `Ctrl+Shift+Space` in the box (or select a part first), or click the Badge. Choose a mode; the rewrite streams in, then **Replace**, **Insert below** or **Copy**. `Ctrl+Z` in the box undoes a Replace.

<img src="screenshots/rewrite.png" width="752" alt="The rewrite panel under the email: the five suggestions with Fix all (3), the modes Fix only, Polish, Professional (chosen), Friendly, Concise, Simplify and Custom, the professional rewrite, and the buttons Replace, Insert below, Copy and Retry">

**Google Docs, Sheets and Slides: one hotkey, one paste.** No setup: the site doesn't need to be one of yours, and Nib asks for no new permission.

1. In your document, select the text and press `Ctrl+C` (on a Mac, `Cmd` for `Ctrl` throughout).
2. Press `Ctrl+Shift+Space`. Nib's panel opens on the page, **From your clipboard**, with the cursor in its box. It says what to do next.
3. Press `Ctrl+V` in the panel. Your text shows in the box, where you can still edit it. Nothing is sent yet.
4. Choose a mode: **Polish**, **Professional**, **Friendly**, **Concise**, **Custom…** (and the others). The rewrite streams in.
5. Press **Copy**. The panel closes, your document gets the cursor back (your text is normally still selected, so the paste replaces it), and a note says "Copied. Press Ctrl+V in your document."
6. Press `Ctrl+V`. The rewrite replaces your selection.

<img src="screenshots/google-docs.png" width="900" alt="A Google Docs-style canvas document with the text selected, and Nib's panel From your clipboard: the pasted text, Polish chosen, the rewrite, and Copy with the note Press Copy, then Ctrl+V in your document.">

`Esc` or the hotkey again closes the panel at any step, stops a rewrite and copies nothing; the next press opens an empty panel. If the rewrite was cut off (**Incomplete**), **Copy** stays off until you tick **Allow Copy anyway**, so a half answer doesn't replace your whole selection. Nib never reads your clipboard itself: the text gets to Nib only through the paste you make, and to Anthropic only when you choose a mode. The rewrite is plain text, so Docs pastes it without bold, links or lists.

**The Badge** (the small round button at the box's corner) shows how the box is doing: the number of suggestions, in the colour of the most important one; a pulsing ring while Nib checks; **✓** when it found nothing; **‖** paused; **○** offline; **$** a budget cap is used up; **!** a problem, with the reason in its tooltip.

**The card** opens when you hover an underline (or press `Alt+Shift+J`). It shows the fix and why, with **Dismiss**, **Add to dictionary** (spelling) and **Turn off** that type. **Dismiss** hides that suggestion in that sentence for 30 days, in every tab; the same mistake elsewhere is still marked. Nib remembers a fingerprint of the suggestion, never your text.

<img src="screenshots/card.png" width="885" alt="The card over the underlined word realy: Spelling, the fix really as a button, Looks like a typo, and Dismiss, Add to dictionary and Turn off spelling">

**When something goes wrong**, the message comes with its way out. In the rewrite panel and in the Badge's panel:

| Button | Shown when | It opens |
|---|---|---|
| **Add your key** / **Check your key** | No key saved, or Anthropic rejected it | Options at **Anthropic API key** |
| **Check models** | A model wasn't found, or Claude rejected the request | Options at **Models** |
| **Budget settings** | A daily or monthly cap is used up | Options at **Budget** |
| **Open Anthropic Console** | A billing or permission problem on your Anthropic account | platform.claude.com |
| **Retry** | Trying again can help (busy, offline, timed out, cut off). The rewrite panel only: live checks try again by themselves at your next pause | Runs the rewrite again |
| **Rewrite anyway** | A cap is used up and **Hard stop** is off | Runs this one rewrite over the cap |

"Text too long" has no button: select a smaller part and press `Ctrl+Shift+Space` again. Every message, with a picture of each, is in [`docs/ERRORS.md`](ERRORS.md).

**Fix all:** click the Badge → the panel lists the box's suggestions → **Fix all**. This applies only clear spelling, grammar and punctuation fixes, never style, from the last to the first. Any whose text changed meanwhile are skipped, and a note says how many went in, for example "Applied 5 of 6". Click a suggestion in the list to open its card.

<img src="screenshots/badge-panel.png" width="752" alt="The Badge's panel: 5 suggestions, each with the old words struck out, the fix and why, the button Fix all (3), and the rewrite modes below">

**Options** (right-click the toolbar icon → Options), section by section. Every change reaches open tabs at once:

| Section | What you set |
|---|---|
| Anthropic API key | Test, save or remove your key |
| Sites | Your sites: add one by its address or from the presets, remove one, checking as you type on or off, and formality (casual, neutral, formal) |
| Dictionary | Words Nib never flags: add, remove, search, import or export a word list (one entry per line). Also from a card, or right-click selected text → **Add "…" to Nib's dictionary** |
| Your writing | English variety (US, UK, India, Australia, Canada) and your style profile (up to 1,500 characters, with examples) |
| Live checking | Which types to show, "Also likely mistakes", how long a pause before a check, the Badge, and **Hide Chrome's own spelling underlines while Nib checks a text box** (off by default; the box gets its own setting back when Nib stops) |
| Budget | Daily and monthly caps, and a hard stop |
| Usage | Cost, checks, rewrites, tokens and accepted and dismissed suggestions, by month, model and day |
| Models | The models and effort for checks and rewrites |
| Keyboard shortcuts | Nib's hotkeys as Chrome has them, and a link to change them |
| Desktop helper | **Use Nib Helper** on or off, whether it's connected and its hotkey, your Nib ID with **Copy**, and the set-up steps (section 15) |
| Back up and move settings | Export and import a settings file (section 9) |
| Diagnostics | Nib's last events for a bug report: **Copy diagnostics**, **Refresh**, **Clear** |

<img src="screenshots/options-sites.png" width="680" alt="Options, Sites: claude.ai, Gmail, LinkedIn and Slack, each with Live checking, its formality and Remove, then Add a site and suggested sites">

## 5. Keyboard shortcuts

| Keys (Mac uses Cmd for Ctrl) | Action |
|---|---|
| `Ctrl+Shift+Space` | Open or close the rewrite panel (selection, or the whole message). In Google Docs, Sheets and Slides, the panel you paste into (section 4) |
| `Alt+Shift+J` | Jump to the next underline and open its card |
| No key until you choose one | Turn checking as you type on or off for the site you're on (a short note says which). On a site Nib isn't on, it opens the popup |
| In a card: `Enter` / `Esc` / `Tab` | Accept / close (back to your text) / move between buttons |
| In the panel: `Esc` | Cancel (stops the request; nothing changes) |
| In the panel: `Tab` / `Shift+Tab` | Move between its buttons, and out of the panel |

**Keyboard only and screen readers.** Everything Nib shows can be reached with the keyboard: the panel opens with focus in it, focus stays there while a rewrite runs or a button goes away, and `Esc` always puts you back in your text. Screen readers read a card's fix and its reason, each suggestion in the Badge's list as a sentence ("Grammar: has, change to have."), and say when a rewrite is ready. The box you type in reads as it does without Nib.

**Options → Keyboard shortcuts** lists each one as Chrome has it now ("Not set" if it has no key) and opens `chrome://extensions/shortcuts`, where you change them. Chrome doesn't give an extension a key it already uses itself, so if one says "Not set", choose a key there. In Firefox it opens **Manage Extension Shortcuts** in `about:addons` instead.

## 6. The popup (toolbar icon)

- **This site:** live checking on/off and the formality level.
- **Pause:** 1 hour, or until tomorrow.
- **Spend:** today's and this month's estimated cost against your caps.
- **Scratchpad:** paste any text, rewrite it, copy the result.
- In Google Docs, Sheets, Slides and Figma it says how to rewrite there: copy in your document, press your hotkey (as you have it set, or **Set one** if none is), paste into Nib's panel, **Copy**, paste back. The Scratchpad works there too.
- On browser pages, the Web Store and PDFs (in Firefox: its own pages, addons.mozilla.org, reader view and PDFs) it says **Not available on this page**; the Scratchpad still works.
- Links to the **practice page** and to **Change the hotkey**.

<img src="screenshots/popup.png" width="380" alt="The popup on a site Nib is on for: Check as I type, Formality, Turn off for this site, Pause for 1 hour or until tomorrow, today's and this month's spend, and the Scratchpad">

## 7. Costs

- Live checks use Claude Haiku 5.5. A typical day of writing costs a few cents.
- Rewrites use Claude Opus 5.5, roughly 1–3 cents each.
- Options → **Budget** sets a daily and a monthly cap (by your local calendar). From 80% of either, the toolbar icon shows an amber **$**, red at the cap. At a cap Nib pauses live checks; a rewrite asks you to confirm, or is blocked if **Hard stop** is on.
- Options → **Usage** shows, for each month, the estimated cost, checks, rewrites, API calls, tokens and accepted and dismissed suggestions, by model and by day. Months before the last keep their totals only. Numbers and model names only, never text.
- Checks by your LanguageTool server (section 8) cost $0 and never count toward the caps. **Usage** lists them as "LanguageTool (your server, free)".
- The Console spend limit is the final safety net.

<img src="screenshots/options-budget.png" width="680" alt="Options, Budget: today and this month against the caps, the daily and monthly cap fields, and Hard stop">

<img src="screenshots/options-usage.png" width="680" alt="Options, Usage for one month: estimated cost, checks, rewrites, API calls, tokens, accepted and dismissed suggestions, then the same by model and by day">

## 8. Checking with LanguageTool (free, no API key)

Live checks can use a LanguageTool server on your own computer instead of Claude. It costs nothing, needs no API key, and what you type stays on your computer. Rewrites always use Claude and need your key: without one, the rewrite panel says so.

**Start a LanguageTool server** (one time, with Docker Desktop or Docker Engine running):

```bash
docker run -d --name languagetool -p 8081:8010 --restart unless-stopped erikvl87/languagetool
```

The first start downloads the image, and the server then takes up to a minute to answer. From then on it starts with Docker. To check that it answers (it prints a few lines of JSON that begin with `{"software":{"name":"LanguageTool"`):

```bash
curl -s -d 'language=en-US&text=I has a apple' http://localhost:8081/v2/check
```

Without Docker: download the LanguageTool zip from languagetool.org (it needs Java 17 or later), unpack it, and in its folder run:

```bash
java -cp languagetool-server.jar org.languagetool.server.HTTPServer --port 8081
```

**Turn it on in Nib:** Options → **Checking engine**.

1. The address is `http://localhost:8081` by default. Click **Test connection**: you should see ✓ with LanguageTool's version. Nib sends a fixed test sentence, never your text.
2. Choose **LanguageTool** or **Hybrid**. Chrome asks once for access to `localhost`, which is your server: allow it. If you don't, nothing changes.

<img src="screenshots/options-engine.png" width="680" alt="Options, Checking engine: Claude (default), LanguageTool or Hybrid, the LanguageTool server address http://localhost:8081, Save address and Test connection">

| Engine | Finds | Sends what you write to | Cost | Needs |
|---|---|---|---|---|
| **Claude** (default) | Spelling, grammar, punctuation, word choice, clarity, tone | Anthropic | A few cents a day | Your API key |
| **LanguageTool** | Spelling, grammar, punctuation, some style | Your LanguageTool server only | $0 | The server |
| **Hybrid** | Spelling, grammar and punctuation from LanguageTool; word choice, clarity and tone from Claude | Both | Less than Claude alone | The server, and your key for Claude's half. Without a key, at a budget cap or offline, only LanguageTool's half runs |

- **The same as with Claude:** underlines, cards, **Accept**, **Fix all**, **Dismiss**, your dictionary, the English variety (Indian English uses British spelling), casual mode (LanguageTool's capitalisation and style rules are off) and formal mode (its stricter rules are on). "Only clear mistakes" leaves out LanguageTool's hints and its stricter suggestions.
- **Different:** LanguageTool doesn't check tone, and its explanations are its own. Unknown words that look like names (a capital letter in mid-sentence or after a title such as "Dr.", a digit, a capital inside the word) are left alone, and so are fixes that only add or remove accents ("cafe", "café"); on a casual site, so are fixes that only change capitals ("omg"). Text that isn't English isn't checked.
- **Offline:** a server on this computer keeps checking.
- **A server on another computer:** use its https address, for example `https://lt.example.org`. Plain http only works for this computer, so your text never crosses a network unencrypted.
- **What is sent:** only the paragraph you're writing (a part of a long paragraph goes with the text just before it), the English variety and which rules to leave out. Your dictionary and style profile stay in Nib. Diagnostics say which engine checks and whether its server is on this computer, never its address.
- **Access:** Chrome's access to your server is asked when you choose LanguageTool or Hybrid, or change the address, never at install. It goes back when you switch to Claude, unless a site you turned on uses the same host.
- **The toolbar** shows no red **!** for a missing key while LanguageTool checks.

## 9. Updating

```bash
cd ~/Apps/nib && git pull && npm ci && npm run build
```

Then `chrome://extensions` → Nib → **reload** (↻). Open tabs on the sites you turned on get the new version by themselves; on other sites the next hotkey press starts it.

With a ready build (section 2): download the new build, delete the old files in Nib's folder and unzip the new `nib-…-chrome.zip` into that same folder, then **reload** Nib the same way. Keep the folder's place: Chrome ties your settings and key to it.

In Firefox, sign the new version and install it over the old one (section 14).

## 10. Backup and other computers

Options → **Back up and move settings** → **Export settings** saves a file with your sites, dictionary, style profile, checking and model choices and budget. Your API key is in it only if you tick **Include my API key**; anyone with that file can then use the key, so keep it private. A pause is not carried over.

On another computer or Chrome profile: install Nib, then **Import settings…**. Nib shows what the file holds before anything changes; **Import** replaces all your settings (and the key, if the file has one: test it under **Anthropic API key**). Chrome asks once for access to the file's sites; any you don't allow are left out and named. A file that isn't Nib's, comes from a newer Nib, or has anything wrong in it is refused with the reasons, and nothing changes. A file from an older Nib is updated as it's read.

## 11. Troubleshooting

| Symptom | Fix |
|---|---|
| No underlines anywhere | Popup: is the site enabled and not paused? A Badge **!** means a problem: click the Badge, and its panel says what and offers the way out (for a key problem, **Add your key** or **Check your key**) |
| Badge shows **$** ("budget") | You hit your daily or monthly cap. Its tooltip says which: live checks wait until midnight, or until the 1st for the monthly cap (your local time). Click the Badge → **Budget settings** to raise the cap, or wait. From 80% of a cap the toolbar icon shows an amber **$**; at the cap it turns red |
| Badge shows **○** ("offline") | Your computer is offline; checks resume by themselves when it's back. If you are online, check your VPN or firewall (it must reach api.anthropic.com) |
| Badge shows **‖** | Nib is paused. Popup → **Resume** |
| Badge **!**: "Couldn't reach your LanguageTool server" | The server isn't running. Start it (`docker start languagetool`), wait a minute, then Options → **Checking engine** → **Test connection**. Check the address too |
| "…isn't LanguageTool's API" or "…couldn't be read" | Something else answers at that address: check the port (the Docker command above uses 8081) |
| "Your LanguageTool server took too long to answer" | It may still be starting (the first minute after Docker starts it), or the computer is busy. Checks try again at your next pause |
| "Your LanguageTool server reported an error" | See its log: `docker logs languagetool`. Restart it with `docker restart languagetool` |
| "Nib needs your permission to reach your LanguageTool server" | Options → **Checking engine** → **Allow access**. Chrome took it away, or it was never given |
| Underlines slightly off after a site update | Reload the tab. If it persists, file a bug with diagnostics |
| Nothing works after moving the folder | Load unpacked again from the new location |
| Hotkey does nothing | Options → **Keyboard shortcuts**: if it says "Not set", Chrome or another extension has that key. Otherwise another app owns it. Choose a key at `chrome://extensions/shortcuts` |
| "Extension context invalidated" after an update | Reload the tab |
| Google Docs: the hotkey opens the popup, not the panel | The browser didn't let Nib run on the page this time (for example, it was still loading, or a browser policy blocks extensions there). Reload the tab and press the hotkey again. The popup's Scratchpad works in the meantime |
| Google Docs: the panel says your clipboard had no text | Copy in your document first: select the text and press `Ctrl+C`. A drawing or a picture has no text to rewrite |
| Google Docs: `Ctrl+V` in the panel does nothing | Click into Nib's box ("Text to rewrite"), then press `Ctrl+V` again. Paste with the keyboard: Docs' own **Edit → Paste** menu isn't Nib's |
| Google Docs: after **Copy**, `Ctrl+V` pastes in the wrong place or pastes your old text | If you clicked elsewhere first, select the text again, then press `Ctrl+V`. If the panel said "Couldn't copy", the browser refused: select the rewrite in the panel, press `Ctrl+C`, then paste |
| Google Docs: bold, links or lists are gone after the paste | The rewrite is plain text. Format it again in Docs |
| A note says Grammarly (or LanguageTool) is also checking the page | Two checkers mark the same mistakes twice. Turn one of them off for that site: Nib's popup → **Disable on this site**, or the other checker's own site setting. The note appears only once; Nib keeps working either way |
| The Badge's tooltip says live checking is off in this field | The field holds more than 50,000 characters. Select the part you want and press `Ctrl+Shift+Space` to rewrite it |
| Nib Helper (the desktop helper) | See section 15, **Troubleshooting the helper** |
| Found a bug | Options → **Diagnostics** → **Copy diagnostics**, then paste it into the bug template in `docs/TESTING.md`. It holds versions, switches, counts and timings, never your text, sites or key |

## 12. Privacy

- Nib reads text only on sites you enabled, or when you call it yourself (hotkey, context menu, Scratchpad, or Nib Helper's hotkey in a desktop app: section 15).
- **Google Docs, Sheets, Slides and Figma:** Nib reads nothing from these pages and never changes them, even if you turned the site on. Its panel holds only what you paste into it. Nib never reads your clipboard (it has no permission to); the pasted text goes to Anthropic only when you choose a mode, and neither it nor the rewrite is saved or logged.
- It never reads password, payment or one-time-code fields.
- To tell whether Grammarly or LanguageTool also runs on a page, Nib only looks for the markers they add to the page. It reads none of their data.
- What's sent to Anthropic, and nothing else of yours:
  - **A check:** only the paragraphs that changed since the last check (a long paragraph goes in parts, each with the text just before it), your dictionary (the first 300 entries), your style profile, and switches: English variety, formality, model and effort. Never the page's address, other boxes or anything else on the page.
  - **A rewrite:** the text you chose (your selection, or the whole message), your instruction in **Custom**, your style profile and English variety.
  - Your key goes with each request, in a header, as Anthropic requires.
- **With LanguageTool** (section 8), a check sends the changed paragraphs, the English variety and which rules to leave out to your LanguageTool server only, and nothing goes to Anthropic. In Hybrid, Claude gets what a Claude check sends. Only Nib's background talks to the server; the pages you write on never do.
- Nothing you type is saved to disk by Nib. Answers to checks are kept in memory only, and are gone when Chrome closes. Usage holds numbers and model names; a dismissed suggestion is kept as a fingerprint; diagnostics hold timings and error codes only.
- **Incognito:** Nib is off in incognito windows unless you allow it (`chrome://extensions` → Nib → **Details** → **Allow in Incognito**). Then it works there with the same sites, settings and key, and keeps nothing more: answers stay in memory, and usage counts and dismissed fingerprints are saved as in a normal window.
- **Your API key** is stored in this Chrome profile's extension storage (`chrome.storage.local`), on this computer's disk, unencrypted. Content scripts and web pages can't read it, but anyone who can use this Chrome profile, or read its files, can. In Firefox it is in Nib's own IndexedDB in your Firefox profile, for the same reason and with the same limits (section 14). On a shared computer:
  - Use your own computer account or a Chrome profile only you use.
  - Set a monthly spend limit in the Console, and turn on **Hard stop** in Options → Budget.
  - Don't export the key with your settings.
  - When you're done, or if you lose control of the computer: revoke the key in the Console (Nib then shows a red **!**), and in Options → **Anthropic API key** click **Remove saved key**.

## 13. Uninstall

`chrome://extensions` → Nib → **Remove**. In Firefox: `about:addons` → Nib → **…** → **Remove**. Optionally revoke the API key in the Console and delete the `~/Apps/nib` folder. If you use Nib Helper, remove it first from its own menu (section 15).

## 14. Firefox

Nib runs in Firefox 142 or newer, on the desktop, with the same features as in Chrome. Firefox installs only add-ons Mozilla has signed, so there are two ways in: a **temporary add-on** to try it (gone when Firefox closes), or **your own signed copy**, which stays.

### Build it

```bash
cd ~/Apps/nib && npm ci && npm run build:firefox
```

The build is in `~/Apps/nib/.output/firefox-mv3`.

### Try it: a temporary add-on

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `~/Apps/nib/.output/firefox-mv3/manifest.json`.
3. The welcome page opens.

Firefox removes it when it closes. Load it again to go on; you may have to set Nib up again, key included. For everyday use, sign your own copy.

### Signing your own copy

Mozilla signs Nib as an **unlisted** add-on: it isn't on addons.mozilla.org's listings, only you have the file, and signing is automatic, usually within minutes. You need a free Mozilla account.

1. Sign in at `addons.mozilla.org`, open the **Developer Hub**, then **Tools** → **Manage API Keys** (the first time, accept the developer agreement). Click **Generate new credentials**. You get a **JWT issuer** (it looks like `user:12345:678`) and a **JWT secret**. Keep the secret private: it signs add-ons as you. Never put it in the repository or a file in it.
2. In a terminal, put them in this session only (typing the secret hides it, and it stays out of your shell history):

```bash
cd ~/Apps/nib
read -r -p "JWT issuer: " WEB_EXT_API_KEY && export WEB_EXT_API_KEY
read -r -s -p "JWT secret: " WEB_EXT_API_SECRET && export WEB_EXT_API_SECRET && echo
```

3. Check everything first, without contacting Mozilla:

```bash
npm run sign:firefox -- --dry-run
```

It builds Nib, zips its sources, runs `verify:build` and Mozilla's linter, and prints what it would send.

4. Sign:

```bash
npm run sign:firefox
```

It uploads the build and its sources (Mozilla's reviewers can rebuild it from them, as the README says) and waits for the signature. The signed `.xpi` lands in `~/Apps/nib/web-ext-artifacts/`. If it times out, the request is still on Mozilla's side: run it again a little later, or download the signed file from the Developer Hub (**My Add-ons** → Nib → **Manage Status & Versions**).

5. Install it: `about:addons` → the gear → **Install Add-on From File…** → pick the `.xpi`. Firefox lists what Nib may access and asks you to agree that Nib sends the text you choose to Anthropic, or to your LanguageTool server; click **Add**.

**Each new version:** a version number can be signed only once, and Mozilla keeps it. After `git pull` (or a change of your own, committed), run `npm run sign:firefox` again and install the new `.xpi` the same way: Firefox updates Nib in place and keeps your settings and key. The script refuses to sign uncommitted changes, so the sources Mozilla gets are the ones you have.

When you're done signing, close the terminal or run `unset WEB_EXT_API_KEY WEB_EXT_API_SECRET`. If the secret leaks, revoke it on the same **Manage API Keys** page.

### What's different in Firefox

Everything in this guide works in Firefox: rewrites, live checks with Claude, LanguageTool or hybrid, cards, the Badge, **Fix all**, the popup, the dictionary, budgets and usage, the hotkeys and the context menu. Where Firefox differs:

- **Access to sites.** Firefox asks when you turn a site on, from Options or the popup, as Chrome does. If the popup closes while Firefox asks, Nib still turns the site on once you allow it. You can also change Nib's site access in `about:addons` → Nib → **Permissions**: taking a site's access away turns Nib off there, but giving access, even to all websites, turns nothing on. Sites are turned on only in Nib.
- **Hotkeys.** Options → **Keyboard shortcuts** → **Change the shortcuts** opens Firefox's **Manage Extension Shortcuts**. On pages where Nib can't run, `Ctrl+Shift+Space` opens the popup in Firefox 149 or newer; in older versions it does nothing there.
- **Pages where Nib can't run:** Firefox's own pages (`about:` pages), addons.mozilla.org, reader view and PDFs.
- **Your API key** is kept in Nib's own IndexedDB in your Firefox profile, which only Nib's background opens (Firefox can't keep `storage.local` from the pages' scripts, as Chrome does). Export and import work the same.
- **Private windows:** Nib is off there until you allow it in `about:addons` → Nib → **Run in Private Windows**. Then it works as in Chrome's incognito: the same sites, answers kept in memory only.
- **Diagnostics** give Firefox's version.
- **Google Docs** works as in Chrome (section 4). Firefox shows no paste prompt: Nib doesn't read the clipboard, you paste into its panel with `Ctrl+V`.

### Troubleshooting in Firefox

| Symptom | Fix |
|---|---|
| Nib is gone after Firefox restarts | It was a temporary add-on. Sign your own copy (above) and install the `.xpi` |
| "This add-on could not be installed because it has not been verified" | Install the signed `.xpi` from `web-ext-artifacts/`, not the zip in `.output/` |
| `npm run sign:firefox` says the credentials aren't set | Set `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET` in the same terminal (above) |
| `npm run sign:firefox` says the version was already used | A version number can be signed only once. Pull or commit the next version, then sign again |
| A site you allowed in Firefox's prompt doesn't get underlines | Options → **Sites**: turn it on there. Access given in `about:addons` alone turns nothing on |
| The hotkey does nothing on `about:` pages or addons.mozilla.org | Nib can't run there, and before Firefox 149 the hotkey can't open the popup either. Click Nib's toolbar icon: its Scratchpad works everywhere |
| "Couldn't reach your LanguageTool server" | As in section 11; also check that Firefox gave Nib access: Options → **Checking engine** → **Allow access** |
| Something else | about:debugging → **This Firefox** → Nib → **Inspect** shows the background's errors; Options → **Diagnostics** → **Copy diagnostics** for a bug report |

## 15. Desktop helper (Windows and macOS)

**Nib Helper** brings Nib's rewrite to any app on your computer: Word, Outlook, Notepad, TextEdit, the Slack or Claude app. Select text, press the helper's hotkey and pick a mode: Nib rewrites it in the browser, with your key, models, style profile, English variety and budget, and the helper pastes the rewrite over your selection. Usage counts it as a rewrite. The helper has no key and no prompts of its own, so the browser with Nib must be open.

It runs on Windows 10 (version 1803 or newer) and 11, and macOS 12 or newer, with Chrome, Edge, Chromium, Brave (macOS) or Firefox. It's optional: until you turn it on, Nib asks for nothing new.

### Get the helper

Take the helper from a run of Nib's **Build** workflow on GitHub, or build it yourself (below, **Build it yourself**); there are no GitHub releases. Options → **Desktop helper** says the same.

1. Signed in to GitHub, open Nib's repository → **Actions** → **Build** → **Run workflow**. **Ref** `main` builds the newest version, the one you get with `git pull` (section 9); a version's commit from `docs/TESTING.md` section 9 builds that version (1.4.1: `e98ce92`; 1.4.0: `d1dbfa6`, and the files below then say 1.4.0 instead of 1.4.1). Click **Run workflow**.
2. When the run is done (a few minutes), open it and download **nib-helper-1.4.1-windows** or **nib-helper-1.4.1-macos** under **Artifacts**. GitHub zips each artifact, so the download holds `nib-helper-1.4.1-windows.zip` (or `nib-helper-1.4.1-macos.zip`): unzip the download once, if your browser didn't, to get the file the steps below use.
3. A run keeps its files for 90 days. After that, run it again.

### Install on Windows

1. In Nib: Options → **Desktop helper** → turn on **Use Nib Helper**. The browser asks once whether Nib may communicate with cooperating native applications: allow it. Then click **Copy** next to **Your Nib ID** (Firefox needs none).
2. Get `nib-helper-1.4.1-windows.zip` (above, **Get the helper**).
3. Extract `nib-helper.exe` to a folder that stays, for example `%LOCALAPPDATA%\Programs\Nib` (type it in File Explorer's address bar, and create the `Nib` folder). Don't open it inside the zip: Set up then refuses, because Windows runs it from a temporary folder.
4. Open `nib-helper.exe`. The program isn't signed, so Windows may say "Windows protected your PC": click **More info** → **Run anyway**. Its icon, a pen nib, appears in the notification area (perhaps behind the **^** arrow).
5. Click the icon → **Set up for browsers…** → paste your Nib ID → **OK**. It sets up Chrome, Edge, Chromium and Firefox for your user (no administrator needed) and starts the helper when you log in.
6. In Options → **Desktop helper**, click **Check again**. It says "Connected to Nib Helper" and your hotkey.

### Install on macOS

1. Step 1 above.
2. Get `nib-helper-1.4.1-macos.zip` (above, **Get the helper**) and double-click it. Drag **Nib Helper** to **Applications**, and open it only from there (macOS runs an app opened from Downloads from a temporary copy, and Set up then refuses).
3. Open Nib Helper. Apple hasn't notarized it, so macOS says it can't check it: click **Done**, then System Settings → **Privacy & Security** → "Nib Helper was blocked…" → **Open Anyway**, and confirm. On macOS 12 to 14, Control-click the app → **Open** → **Open** works too.
4. Its pen nib appears in the menu bar. Click it → **Set up for browsers…** → paste your Nib ID → **OK**.
5. Give it **Accessibility**, so it can press `Cmd+C` and `Cmd+V` for you: in its menu, **Allow Accessibility…** opens System Settings → Privacy & Security → **Accessibility**; turn on **Nib Helper**. (The hotkey offers the same until you do.)
6. In Options → **Desktop helper**, click **Check again**.

### Use it

1. Select text in any app.
2. Press the helper's hotkey: **Ctrl+Alt+Space** on Windows, **Ctrl+Shift+Space** on macOS (the Control key; Nib's own browser hotkey there is `Cmd+Shift+Space`).
3. A menu opens at the pointer: **Fix only**, **Polish**, **Professional**, **Friendly**, **Concise**, **Simplify**, **Custom…**. Click one, press its number (1 to 7), or use the arrow keys and `Enter`. `Esc` closes it and nothing happens. **Custom…** asks how to rewrite it (up to 1,000 characters).
4. A small window shows "Rewriting (Polish)…", then "Thinking…" and how much has arrived. **Cancel**, `Esc` or the hotkey again stops it: nothing is pasted, and the request stops, so nothing more is billed.
5. The rewrite replaces your selection, and your clipboard is put back as it was.

What the helper may say:

| It says | What it means |
|---|---|
| "Select some text first." | Nothing was selected, or the app didn't copy within 1.5 seconds. Select the text and press the hotkey again |
| "… characters are selected. Nib rewrites up to 20,000 at a time: select a part." | As in the panel: select a smaller part |
| "No changes needed." | Nothing to change; nothing was pasted |
| "The rewrite was cut off": **Paste anyway**, **Copy instead**, **Cancel** | The answer ended early. **Copy instead** puts it on the clipboard so you can look at it first |
| "Check the facts: …", "Much shorter than your text", "A code block changed" | The panel's warnings, shown after the paste: check the pasted text |
| "Add your API key to start using Nib." with **Open settings** | Nib's messages come with the panel's ways out: **Open settings** opens Options at the key, the budget or the models. At a cap with **Hard stop** off, it asks "Rewrite anyway?" |
| "You switched windows, so the rewrite is on the clipboard. Paste it with Ctrl+V." | You moved to another window while it rewrote, so it pasted nowhere |
| "The app didn't take the paste. The rewrite is on the clipboard: press Ctrl+V to paste it." | A read-only field, or an app that ignores keys from other programs |
| "Nib doesn't read password fields." / "Secure input is on…" | On purpose. On macOS, secure input stays on while any password field has focus, in any app |
| "This app runs as administrator, so Windows won't let Nib Helper copy or paste in it." | Windows blocks it. Copy the text into Nib's Scratchpad instead (popup → **Scratchpad**) |
| "Open Chrome (or Firefox) with Nib, then press the hotkey again." | No browser with Nib is connected: open it, or turn on **Use Nib Helper** in Options |
| "Nib is newer than Nib Helper. Get the helper of the same version as Nib: …", "Nib Helper is newer than Nib. Update Nib to the same version as the helper.", "Nib and Nib Helper are different versions. Use the same version of both." | Nib and the helper don't match, so nothing is rewritten: use the same version of both (below, **Update**) |
| "The connection to the browser was lost, so nothing was pasted." | The browser closed, or the helper was turned off, during the rewrite |

Good to know:

- **Formatting.** The rewrite is plain text: in Word or Slack, bold, links and lists in the rewritten part are lost. Format it again.
- **Your clipboard.** The helper copies your selection with `Ctrl+C` (`Cmd+C`), then puts back what you had (text, pictures, files), right after the copy and again after the paste. Its own writes are marked so Windows clipboard history (`Win+V`), the cloud clipboard and macOS clipboard managers that follow the nspasteboard.org convention leave them out. The copy the app itself makes of your selection may still show in clipboard history: that one is the app's.
- **The hotkey.** If another app has it, the helper keeps running without it: its menu says "… is taken by another app: change it", and so does Options. **Change hotkey…** takes a name like `Ctrl+Alt+R` (macOS: `Ctrl+Option+R` or `Cmd+Shift+R`). A hotkey needs `Ctrl`, `Alt`/`Option` or `Win`/`Cmd`, unless it's F13 or higher; `Esc` and `Ctrl+C`/`Ctrl+V` can't be one.
- **Two browsers with Nib** (Chrome and Firefox, or two profiles): the helper uses the one that connected last.
- **Its menu**: what it's connected to, the hotkey, **Change hotkey…**, **Set up for browsers…**, **Open Nib settings**, **Remove from this computer…**, **Quit Nib Helper** (and on macOS **Allow Accessibility…** until you do).
- **The command line**: `nib-helper status` says what is set up and whether it runs; `nib-helper install --extension-id <your Nib ID>`, `nib-helper uninstall` and `nib-helper version` do the rest. On macOS the program is `/Applications/Nib Helper.app/Contents/MacOS/nib-helper`.

### Update

Use Nib and Nib Helper of the same version: take the helper from a Build run on the commit your Nib comes from (`main` after `git pull`), or build both from one commit. If they differ, both say which one to update and to use the same version of both.

1. Quit Nib Helper from its menu.
2. Replace the program with the new one (**Get the helper**), in the same place (Windows: `nib-helper.exe` in its folder; macOS: Nib Helper in Applications), and open it.
3. macOS: give Accessibility again. macOS treats each version as a new program: in Privacy & Security → **Accessibility**, select Nib Helper, remove it with **–**, then turn on the new one (or add it with **+**).

If you put it somewhere else, run **Set up for browsers…** again: `nib-helper status` and Options say so.

### Remove

In its menu, **Remove from this computer…** → **Remove** takes away its browser registrations, its login item and its settings, then quits. Then delete the program, and on macOS remove it from **Accessibility**. In Nib, turn off **Use Nib Helper**: Nib gives the permission back.

### Build it yourself

In your checkout of Nib (the commit your Nib comes from), with Go 1.26 (go.dev): `bash helper/packaging/package-windows.sh` builds `helper/dist/nib-helper-1.4.1-windows.zip` on any computer; `bash helper/packaging/package-macos.sh` builds `helper/dist/nib-helper-1.4.1-macos.zip` on a Mac with Xcode's command line tools (`xcode-select --install`).

### Privacy

- The helper has no key, no network access and no prompts. It talks only to the browser, through a socket only your user can open.
- It reads your clipboard only after you press its hotkey, and only what its own `Ctrl+C` copied, then puts your clipboard back.
- It writes no text to disk and keeps no log. Its settings file holds the hotkey and your Nib IDs; the text stays in memory for one rewrite.
- What goes to Anthropic is what a rewrite in the panel sends (section 12): the selected text, your instruction in **Custom**, your style profile and English variety.
- It never reads password fields, and does nothing while macOS secure input is on.

### Troubleshooting the helper

| Symptom | Fix |
|---|---|
| Options: "Nib Helper isn't set up for … yet" | In the helper's menu, **Set up for browsers…** with the Nib ID Options shows, then **Check again** |
| Options: "set up for another Nib ID" | You loaded Nib from another folder, so its ID changed. **Set up for browsers…** again with the ID Options shows now |
| Options: "set up but isn't running" | Open Nib Helper. It connects within a few seconds |
| Options or the helper: "older than Nib", "newer than Nib" or "different versions" | Use both of the same version: take the helper from a Build run on the commit your Nib comes from (**Get the helper**), or build both from one commit |
| The hotkey does nothing | Look at the helper's menu: if the hotkey is taken, **Change hotkey…**. No icon? Open Nib Helper again |
| "Select some text first" though text is selected | Some apps copy slowly or only when their window is active. Click into the text, select it again and press the hotkey. Or copy it into Nib's Scratchpad |
| "Set up didn't finish: … temporary …" | Move the helper where the message says, open it from there, and Set up again |
| macOS: "Nib Helper needs Accessibility" after an update | Privacy & Security → **Accessibility**: remove Nib Helper with **–**, then turn on the new one |
| macOS: "Apple could not verify Nib Helper" | Privacy & Security → **Open Anyway** (step 3 of the install) |
| Windows: "Windows protected your PC" | **More info** → **Run anyway** |
| Windows: your antivirus removes `nib-helper.exe` | It presses keys and uses the clipboard for you, which some antivirus programs flag in unsigned programs. Allow it, or build it yourself |
| The rewritten part lost its formatting | The rewrite is plain text. Format it again |
