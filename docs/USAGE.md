# Using Nib

> **Build status.** This guide describes Nib v1.0. Nib is built in phases (see the status table in `CLAUDE.md`). Today (Phase 3) it tests and saves your API key, lets you choose the models, and rewrites text on any site: press the hotkey, click the Nib badge on a site you turned on, or right-click → **Rewrite with Nib**, then **Replace**, **Insert below** or **Copy**, with `Ctrl+Z` or **Back to original** to undo. On sites you turned on, it also checks as you write: after you pause, mistakes are underlined; hover one (or press `Alt+Shift+J`) for the card with **Accept**, **Dismiss**, **Add to dictionary** and **Turn off** that type; the Badge shows the count and Nib's state, and its panel lists the suggestions with **Fix all**. Sending a message or clearing a box takes its underlines away. The popup turns Nib on or off for a site, pauses it, shows today's spend against a $1 daily cap, and has the Scratchpad. There is a practice page. Per-site formality in the popup, the dictionary and style profile pages, budget settings, usage history and export arrive in later phases.

## 1. What you need (one time)

| Item | Why | Where |
|---|---|---|
| Chrome, Edge, Brave or Arc | Nib is a Chromium extension | Already installed |
| Git | To download and update Nib | git-scm.com |
| Node.js LTS (24.x) | To build Nib | nodejs.org |
| An Anthropic Console account with an API key | Nib calls Claude with **your** key. API billing is separate from a claude.ai subscription | platform.claude.com → API keys |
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

## 3. First run (about 2 minutes)

1. The Nib options page opens. Paste your API key and click **Test**. You should see ✓ (the key is then saved). Until a working key is saved, the toolbar icon shows a red **!**.
2. Tick the sites for live checking: Gmail, claude.ai, ChatGPT, LinkedIn, Slack, WhatsApp Web, Outlook, GitHub. You can change this any time.
3. Set your budget (defaults: $1 per day, $10 per month).
4. Optional: add words Nib should never flag (names, company and tech terms) and a short style profile, e.g. "Friendly but professional. Short sentences. British spelling."
5. Try everything on the **practice page** (popup → **Practice page**, or Options → **Try it on the practice page**). It has a one-line box, a text box and a rich text box full of mistakes, and **Start over** puts them back.

## 4. Everyday use

| You're… | What happens | What you do |
|---|---|---|
| Writing an email in Gmail | After you pause, mistakes are underlined: red = spelling and grammar, blue = clarity, violet = tone | Hover → **Accept**. Before sending, press `Ctrl+Shift+Space` → **Polish** → review → **Replace** |
| Replying in Gmail | The quoted email and your signature are never checked or rewritten | Same as above |
| Writing a prompt on claude.ai or ChatGPT | Casual mode: only clear mistakes. Code, markdown and tags are left alone. Enter still sends, and the underlines go with the message | Fix what's underlined; send as usual |
| Posting on LinkedIn | Formal mode: also clarity and tone suggestions | `Ctrl+Shift+Space` → **Professional** or **Concise** |
| Chatting on Slack or WhatsApp | Casual mode, so no nagging about informal style | Accept what you like |
| On any other website | No live checking (privacy) | Select text or click into the box → `Ctrl+Shift+Space`. Or popup → **Enable on this site** |
| In Google Docs or a desktop app | Nib can't read these editors | Copy the text → Nib popup → **Scratchpad** → rewrite → **Copy** → paste back |

**The Badge** (the small round button at the box's corner) shows how the box is doing: the number of suggestions, in the colour of the most important one; a pulsing ring while Nib checks; **✓** when it found nothing; **‖** paused; **○** offline; **$** a budget cap is used up; **!** a problem, with the reason in its tooltip.

**The card** opens when you hover an underline (or press `Alt+Shift+J`). It shows the fix and why, with **Dismiss**, **Add to dictionary** (spelling) and **Turn off** that type. **Dismiss** hides that suggestion in that sentence for 30 days, in every tab; the same mistake elsewhere is still marked. Nib remembers a fingerprint of the suggestion, never your text.

**Fix all:** click the Badge → the panel lists the box's suggestions → **Fix all**. This applies only clear spelling, grammar and punctuation fixes, never style, from the last to the first. Any whose text changed meanwhile are skipped, and a note says how many went in, for example "Applied 5 of 6". Click a suggestion in the list to open its card.

## 5. Keyboard shortcuts

| Keys (Mac uses Cmd for Ctrl) | Action |
|---|---|
| `Ctrl+Shift+Space` | Open or close the rewrite panel (selection, or the whole message) |
| `Alt+Shift+J` | Jump to the next underline and open its card |
| No key until you choose one | Turn checking as you type on or off for the site you're on (a short note says which). On a site Nib isn't on, it opens the popup |
| In a card: `Enter` / `Esc` / `Tab` | Accept / close (back to your text) / move between buttons |
| In the panel: `Esc` | Cancel (stops the request; nothing changes) |

**Options → Keyboard shortcuts** lists each one as Chrome has it now ("Not set" if it has no key) and opens `chrome://extensions/shortcuts`, where you change them. Chrome doesn't give an extension a key it already uses itself, so if one says "Not set", choose a key there.

## 6. The popup (toolbar icon)

- **This site:** live checking on/off and the formality level.
- **Pause:** 1 hour, or until tomorrow.
- **Today:** estimated cost and number of checks.
- **Scratchpad:** paste any text, rewrite it, copy the result.
- On browser pages, the Web Store and PDFs it says **Not available on this page**; the Scratchpad still works.
- Links to the **practice page** and to **Change the hotkey**.

## 7. Costs

- Live checks use Claude Haiku 5.5. A typical day of writing costs a few cents.
- Rewrites use Claude Opus 5.5, roughly 1–3 cents each.
- Options → **Usage** shows tokens and estimated dollars per day. Nib pauses live checks when it hits your cap. The Console spend limit is the final safety net.

## 8. Updating

```bash
cd ~/Apps/nib && git pull && npm ci && npm run build
```

Then `chrome://extensions` → Nib → **reload** (↻). Open tabs on the sites you turned on get the new version by themselves; on other sites the next hotkey press starts it.

## 9. Backup and other computers

Options → **Export settings** saves sites, dictionary, style profile and budget (the key is excluded unless you tick it). On another computer or Chrome profile: install, then **Import settings**.

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| No underlines anywhere | Popup: is the site enabled and not paused? Badge "!" means a key problem; open Options → Test |
| Badge shows **$** ("budget") | You hit your daily or monthly cap. Live checks wait until midnight, or until the 1st for the monthly cap (your local time). Raise the cap in Options → Budget, or wait. From 80% of a cap the toolbar icon shows an amber **$**; at the cap it turns red |
| Badge shows **○** ("offline") | Your computer is offline; checks resume by themselves when it's back. If you are online, check your VPN or firewall (it must reach api.anthropic.com) |
| Badge shows **‖** | Nib is paused. Popup → **Resume** |
| Underlines slightly off after a site update | Reload the tab. If it persists, file a bug with diagnostics |
| Nothing works after moving the folder | Load unpacked again from the new location |
| Hotkey does nothing | Another app or extension owns it. Rebind at `chrome://extensions/shortcuts` |
| "Extension context invalidated" after an update | Reload the tab |
| A note says Grammarly (or LanguageTool) is also checking the page | Two checkers mark the same mistakes twice. Turn one of them off for that site: Nib's popup → **Disable on this site**, or the other checker's own site setting. The note appears only once; Nib keeps working either way |
| The Badge's tooltip says live checking is off in this field | The field holds more than 50,000 characters. Select the part you want and press `Ctrl+Shift+Space` to rewrite it |
| Found a bug | Options → Diagnostics → **Copy** and use the bug template in `docs/TESTING.md` |

## 11. Privacy

- Nib reads text only on sites you enabled, or when you call it yourself (hotkey, context menu, Scratchpad).
- It never reads password, payment or one-time-code fields.
- To tell whether Grammarly or LanguageTool also runs on a page, Nib only looks for the markers they add to the page. It reads none of their data.
- What's sent to Anthropic: only the paragraphs being checked or rewritten, plus your dictionary and style profile.
- Nothing you type is saved to disk by Nib. Diagnostics contain timings and error codes only.
- Your API key is stored in this Chrome profile's extension storage. On a shared computer, set a Console spend limit, and revoke the key in the Console if you lose control of the computer.

## 12. Uninstall

`chrome://extensions` → Nib → **Remove**. Optionally revoke the API key in the Console and delete the `~/Apps/nib` folder.
