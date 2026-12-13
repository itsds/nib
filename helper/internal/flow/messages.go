package flow

import (
	"fmt"
	"strconv"
)

// The helper's words. Errors from Nib itself use the extension's message for
// the code (src/shared/errors.ts), so the panel and the helper say the same.
const (
	titleNotRead       = "Nib Helper didn't copy anything"
	titleAccessibility = "Nib Helper needs Accessibility"
	titleNoBrowser     = "Nib isn't connected"
	titleUpdate        = "Update needed"
	titleNothing       = "Nothing selected"
	titleTooLong       = "Too much text"
	titleCustom        = "Custom rewrite"
	titleBusy          = "The clipboard is busy"
	titleNib           = "Nib"
	titleDone          = "Nib"
	titleIncomplete    = "The rewrite was cut off"

	msgPassword    = "Nib doesn't read password fields."
	msgSecureInput = "Secure input is on (a password field or another app turned it on), so Nib can't copy or paste. Try again once it's off."
	msgElevated    = "This app runs as administrator, so Windows won't let Nib Helper copy or paste in it."
	msgKeysBlocked = "The system didn't let Nib Helper press the copy keys."
	msgKeysHeld    = "Let go of the hotkey's keys after pressing it, then try again."

	msgAccessibility = "To copy your selection and paste the rewrite, Nib Helper needs Accessibility: System Settings → Privacy & Security → Accessibility → Nib Helper."

	// MsgNoBrowser is DSK-25's message.
	MsgNoBrowser = "Open Chrome (or Firefox) with Nib, then press the hotkey again."
	msgNoBrowser = MsgNoBrowser + " If it's open, turn on Desktop helper in Nib's Options."

	// DSK-32's messages. There are no releases (PLAN D-12): the helper comes
	// from a run of the Build workflow, or is built with helper/packaging.
	msgUpdateHelper = "Nib is newer than Nib Helper. Get the helper of the same version as Nib: from a run of Nib's Build workflow on GitHub, or build it with helper/packaging."
	msgUpdateNib    = "Nib Helper is newer than Nib. Update Nib to the same version as the helper."
	msgUpdateEither = "Nib and Nib Helper are different versions. Use the same version of both."

	// MsgNothingSelected is DSK-06's message.
	MsgNothingSelected = "Select some text first."
	msgNothingSelected = MsgNothingSelected

	labelCustom           = "How should Nib rewrite it?"
	msgInstructionTooLong = "Keep the instruction under 1,000 characters."

	msgBusy        = "Another program is using the clipboard. Try again in a moment."
	msgNotRestored = "Another program is using the clipboard, so Nib Helper couldn't put back what you had copied."

	msgRewriteAnyway = "Rewrite anyway?"
	msgLost          = "The connection to the browser was lost, so nothing was pasted."
	msgTimeout       = "Nib didn't answer in time, so nothing was pasted."

	// MsgNoChange is DSK-16's message.
	MsgNoChange   = "No changes needed."
	msgNoChange   = MsgNoChange
	msgIncomplete = "It may end mid-sentence. Paste it anyway, or copy it to look at it first?"

	progressThinking = "Thinking…"
)

var (
	buttonsAccessibility = []string{"Open System Settings", "Cancel"}
	buttonsOverride      = []string{"Rewrite anyway", "Cancel"}
	buttonsSettings      = []string{"Open settings", "Close"}
	buttonsIncomplete    = []string{"Paste anyway", "Copy instead", "Cancel"}
)

func (f *Flow) pasteKeys() string {
	if f.Mac {
		return "Cmd+V"
	}
	return "Ctrl+V"
}

// The rewrite is on the clipboard because you switched windows (DSK-15).
func (f *Flow) switched() string {
	return "You switched windows, so the rewrite is on the clipboard. Paste it with " + f.pasteKeys() + "."
}

// The rewrite is on the clipboard because you asked for a copy (DSK-17).
func (f *Flow) copied() string {
	return "The rewrite is on the clipboard. Paste it with " + f.pasteKeys() + "."
}

// The app didn't read the clipboard (DSK-14).
func (f *Flow) notPasted() string {
	return "The app didn't take the paste. The rewrite is on the clipboard: press " + f.pasteKeys() + " to paste it."
}

func thousands(n int) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}

// DSK-07's message.
func tooLong(n, limit int) string {
	return fmt.Sprintf("%s characters are selected. Nib rewrites up to %s at a time: select a part.", thousands(n), thousands(limit))
}

func progressText(label string) string { return "Rewriting (" + label + ")…" }

func progressWriting(chars int) string {
	return "Writing… " + thousands(chars) + " characters"
}
