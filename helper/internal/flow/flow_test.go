package flow_test

import (
	"context"
	"maps"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/flow/flowtest"
	"github.com/itsds/nib/helper/internal/hub"
)

var fast = flow.Timing{
	Poll:         time.Millisecond,
	ModifierWait: 40 * time.Millisecond,
	CopyWait:     40 * time.Millisecond,
	BusyWait:     40 * time.Millisecond,
	PasteWait:    40 * time.Millisecond,
	RestoreDelay: time.Millisecond,
}

type rig struct {
	flow    *flow.Flow
	desktop *flowtest.Desktop
	ui      *flowtest.UI
	bridge  *flowtest.Bridge
	before  flowtest.Content
}

func newRig(selection string) *rig {
	d := flowtest.NewDesktop(selection)
	u := &flowtest.UI{Mode: "polish"}
	b := &flowtest.Bridge{State: hub.Ready}
	return &rig{
		flow:    &flow.Flow{System: d, Clipboard: d, UI: u, Bridge: b, Timing: fast},
		desktop: d, ui: u, bridge: b,
		before: d.Clipboard(),
	}
}

func (r *rig) run(t *testing.T, want flow.Outcome) {
	t.Helper()
	if got := r.flow.Run(context.Background()); got != want {
		t.Fatalf("outcome %q, want %q (notices %v)", got, want, r.ui.Notices)
	}
}

// clipboardBack: your clipboard is what it was, every format (DSK-08).
func (r *rig) clipboardBack(t *testing.T) {
	t.Helper()
	if got := r.desktop.Clipboard(); !maps.Equal(got, r.before) {
		t.Fatalf("clipboard %v, want %v", got, r.before)
	}
}

// untouched: no keys sent and no clipboard writes (DSK-25, DSK-36–DSK-38).
func (r *rig) untouched(t *testing.T) {
	t.Helper()
	if len(r.desktop.Keys) != 0 || len(r.desktop.Writes) != 0 || len(r.bridge.Requests) != 0 {
		t.Fatalf("keys %v, writes %d, requests %d", r.desktop.Keys, len(r.desktop.Writes), len(r.bridge.Requests))
	}
}

func (r *rig) notPasted(t *testing.T, doc string) {
	t.Helper()
	if len(r.desktop.Pastes) != 0 || r.desktop.Doc() != doc {
		t.Fatalf("pasted %v, document %q", r.desktop.Pastes, r.desktop.Doc())
	}
}

func (r *rig) noticeHas(t *testing.T, part string) {
	t.Helper()
	for _, n := range r.ui.Notices {
		if strings.Contains(n.Text, part) {
			return
		}
	}
	t.Fatalf("no notice says %q: %v", part, r.ui.Notices)
}

// noRelease: no notice points to a release; there are none (PLAN D-12).
func (r *rig) noRelease(t *testing.T) {
	t.Helper()
	for _, n := range r.ui.Notices {
		if strings.Contains(strings.ToLower(n.Title+" "+n.Text), "release") {
			t.Fatalf("a notice speaks of a release: %v", n)
		}
	}
}

func answer(result hub.Result, err error) func(context.Context, hub.Request, func(hub.Event)) (hub.Result, error) {
	return func(context.Context, hub.Request, func(hub.Event)) (hub.Result, error) { return result, err }
}

func TestFlow(t *testing.T) {
	t.Run("DSK-01: select, hotkey, mode, rewritten through Nib and pasted over the selection; your clipboard back", func(t *testing.T) {
		r := newRig("teh quick fox")
		var during flowtest.Content
		r.bridge.Answer = func(ctx context.Context, req hub.Request, on func(hub.Event)) (hub.Result, error) {
			during = r.desktop.Clipboard()
			return flowtest.Upper(ctx, req, on)
		}
		r.run(t, flow.Pasted)
		if r.desktop.Doc() != "TEH QUICK FOX" {
			t.Fatalf("document %q", r.desktop.Doc())
		}
		if len(r.bridge.Requests) != 1 || r.bridge.Requests[0] != (hub.Request{Mode: "polish", Text: "teh quick fox"}) {
			t.Fatalf("requests %+v", r.bridge.Requests)
		}
		if strings.Join(r.desktop.Keys, ",") != "copy,paste" {
			t.Fatalf("keys %v", r.desktop.Keys)
		}
		if len(r.ui.Menus) != 1 || len(r.ui.Menus[0]) != 7 || r.ui.Menus[0][6].ID != "custom" {
			t.Fatalf("menu %v", r.ui.Menus)
		}
		// DSK-08: put back right after the copy, and again after the paste.
		if !maps.Equal(during, r.before) {
			t.Fatalf("clipboard during the rewrite %v", during)
		}
		r.clipboardBack(t)
		if r.ui.Open != 0 || len(r.ui.Steps) < 2 || !strings.HasPrefix(r.ui.Steps[0], "Rewriting (Polish)") {
			t.Fatalf("progress %v open %d", r.ui.Steps, r.ui.Open)
		}
		// DSK-11: every write the helper made is marked for history.
		for _, w := range r.desktop.Writes {
			if w.By == "helper" && !w.Marked {
				t.Fatalf("unmarked write %+v", w)
			}
		}
	})

	t.Run("DSK-01: the spaces and line breaks around the selection stay", func(t *testing.T) {
		r := newRig("  first paragraph\r\n")
		r.run(t, flow.Pasted)
		if r.bridge.Requests[0].Text != "first paragraph" {
			t.Fatalf("sent %q", r.bridge.Requests[0].Text)
		}
		if r.desktop.Doc() != "  FIRST PARAGRAPH\n" {
			t.Fatalf("document %q", r.desktop.Doc())
		}
	})

	t.Run("DSK-04: Cancel in the progress window stops the rewrite in Nib and pastes nothing", func(t *testing.T) {
		r := newRig("hello")
		var stopped atomic.Bool
		r.bridge.Answer = func(ctx context.Context, req hub.Request, on func(hub.Event)) (hub.Result, error) {
			<-ctx.Done()
			stopped.Store(true)
			return hub.Result{}, ctx.Err()
		}
		r.ui.OnProgress = func(cancel func()) { go cancel() }
		r.run(t, flow.Cancelled)
		if !stopped.Load() {
			t.Fatal("the request wasn't cancelled")
		}
		r.notPasted(t, "hello")
		r.clipboardBack(t)
	})

	t.Run("DSK-04: an answer that arrives with the cancel is not pasted", func(t *testing.T) {
		r := newRig("hello")
		r.ui.OnProgress = func(cancel func()) { cancel() }
		r.run(t, flow.Cancelled)
		r.notPasted(t, "hello")
		r.clipboardBack(t)
	})

	t.Run("DSK-04: the hotkey again cancels the running rewrite", func(t *testing.T) {
		r := newRig("hello")
		started := make(chan struct{})
		r.bridge.Answer = func(ctx context.Context, req hub.Request, on func(hub.Event)) (hub.Result, error) {
			close(started)
			<-ctx.Done()
			return hub.Result{}, ctx.Err()
		}
		done := make(chan flow.Outcome, 1)
		runner := &flow.Runner{New: func() *flow.Flow { return r.flow }, Done: func(o flow.Outcome) { done <- o }}
		if !runner.Hotkey() {
			t.Fatal("no run started")
		}
		<-started
		if runner.Hotkey() {
			t.Fatal("a second run started")
		}
		if o := <-done; o != flow.Cancelled {
			t.Fatalf("outcome %q", o)
		}
		r.notPasted(t, "hello")
		r.clipboardBack(t)
		if runner.Running() {
			t.Fatal("still running")
		}
	})

	t.Run("DSK-05: the hotkey while the mode menu is open closes it; never a second flow", func(t *testing.T) {
		r := newRig("hello")
		r.ui.Mode = flowtest.Wait
		var made atomic.Int32
		done := make(chan flow.Outcome, 1)
		runner := &flow.Runner{
			New:  func() *flow.Flow { made.Add(1); return r.flow },
			Done: func(o flow.Outcome) { done <- o },
		}
		runner.Hotkey()
		for r.ui.MenusShown() == 0 {
			time.Sleep(time.Millisecond)
		}
		runner.Hotkey()
		if o := <-done; o != flow.Cancelled {
			t.Fatalf("outcome %q", o)
		}
		if made.Load() != 1 || len(r.bridge.Requests) != 0 {
			t.Fatalf("flows %d, requests %d", made.Load(), len(r.bridge.Requests))
		}
		r.clipboardBack(t)
	})

	t.Run("DSK-05: the hotkey in the helper's own window does nothing", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.Self = true
		r.run(t, flow.Ignored)
		r.untouched(t)
	})

	t.Run("DSK-06: nothing selected: the copy changes nothing; your clipboard is untouched", func(t *testing.T) {
		r := newRig("")
		r.desktop.Document = "some text"
		r.run(t, flow.NothingSelected)
		r.noticeHas(t, flow.MsgNothingSelected)
		r.clipboardBack(t)
		for _, w := range r.desktop.Writes {
			if w.By == "helper" {
				t.Fatalf("the helper wrote %+v", w)
			}
		}
		if len(r.bridge.Requests) != 0 {
			t.Fatal("sent")
		}
	})

	t.Run("DSK-06: only spaces selected; your clipboard comes back", func(t *testing.T) {
		r := newRig(" \n\t ")
		r.run(t, flow.NothingSelected)
		r.noticeHas(t, flow.MsgNothingSelected)
		r.clipboardBack(t)
		if len(r.bridge.Requests) != 0 || len(r.ui.Menus) != 0 {
			t.Fatal("went on")
		}
	})

	t.Run("DSK-06: an app that ignores the copy keys reads as nothing selected", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.IgnoreKeys = true
		r.run(t, flow.NothingSelected)
		r.clipboardBack(t)
	})

	t.Run("DSK-07: over 20,000 characters (counted as Nib counts them): say so, send nothing", func(t *testing.T) {
		r := newRig(strings.Repeat("a", 20001))
		r.run(t, flow.TooLong)
		r.noticeHas(t, "20,001 characters are selected")
		r.noticeHas(t, "up to 20,000")
		if len(r.bridge.Requests) != 0 || len(r.ui.Menus) != 0 {
			t.Fatal("sent")
		}
		r.clipboardBack(t)

		emoji := newRig(strings.Repeat("😀", 10001)) // 20,002 UTF-16 units
		emoji.run(t, flow.TooLong)

		exact := newRig(strings.Repeat("a", 20000))
		exact.run(t, flow.Pasted)
	})

	t.Run("DSK-08: rich text, an image and files on the clipboard all come back", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.SetClipboard(flowtest.Content{"text": "a", "html": "<i>a</i>", "rtf": "{\\rtf a}", "image": "PNG", "files": "C:\\a.txt"})
		r.before = r.desktop.Clipboard()
		r.run(t, flow.Pasted)
		r.clipboardBack(t)

		empty := newRig("hello")
		empty.desktop.SetClipboard(flowtest.Content{})
		empty.before = empty.desktop.Clipboard()
		empty.run(t, flow.Pasted)
		empty.clipboardBack(t)
	})

	t.Run("DSK-10: a busy clipboard is tried again for up to 1 s", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.BusyCalls = 3
		r.run(t, flow.Pasted)
		r.clipboardBack(t)
	})

	t.Run("DSK-10: still busy: say so, send no keys, your clipboard untouched", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.BusyCalls = 1 << 20
		r.run(t, flow.Busy)
		r.noticeHas(t, "Another program is using the clipboard")
		if len(r.desktop.Keys) != 0 {
			t.Fatalf("keys %v", r.desktop.Keys)
		}
		r.desktop.BusyCalls = 0
		r.clipboardBack(t)
	})

	t.Run("DSK-12: waits for the hotkey's keys to be released before Ctrl+C", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.HeldPolls = 5
		r.run(t, flow.Pasted)
		if r.desktop.HeldChecks < 6 {
			t.Fatalf("checked %d times", r.desktop.HeldChecks)
		}
	})

	t.Run("DSK-12: keys still held after the wait: no Ctrl+Alt+C", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.HeldPolls = 1 << 20
		r.run(t, flow.Refused)
		r.untouched(t)
	})

	t.Run("DSK-13: the app read the rewrite, so your clipboard goes back", func(t *testing.T) {
		r := newRig("hello")
		r.run(t, flow.Pasted)
		if len(r.desktop.Pastes) != 1 || r.desktop.Pastes[0] != "HELLO" {
			t.Fatalf("pastes %v", r.desktop.Pastes)
		}
		r.clipboardBack(t)
	})

	t.Run("DSK-14: the app doesn't take the paste: the rewrite stays on the clipboard", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.ReadOnly = true
		r.run(t, flow.LeftOnClipboard)
		if r.desktop.Clipboard()["text"] != "HELLO" {
			t.Fatalf("clipboard %v", r.desktop.Clipboard())
		}
		r.noticeHas(t, "press Ctrl+V to paste it")

		mac := newRig("hello")
		mac.flow.Mac = true
		mac.desktop.ReadOnly = true
		mac.run(t, flow.LeftOnClipboard)
		mac.noticeHas(t, "press Cmd+V to paste it")
	})

	t.Run("DSK-15: you closed the window: no paste, the rewrite is on the clipboard", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.Gone = true
		r.run(t, flow.LeftOnClipboard)
		r.noticeHas(t, "You switched windows")
		if strings.Join(r.desktop.Keys, ",") != "copy" || r.desktop.Clipboard()["text"] != "HELLO" {
			t.Fatalf("keys %v clipboard %v", r.desktop.Keys, r.desktop.Clipboard())
		}
	})

	t.Run("DSK-15: another window came to the front: no paste there", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.SwitchedTo = 2
		r.run(t, flow.LeftOnClipboard)
		r.notPasted(t, "hello")
	})

	t.Run("DSK-16: no change: say so, paste nothing", func(t *testing.T) {
		r := newRig("Fine as it is.")
		r.bridge.Answer = answer(hub.Result{Text: "Fine as it is.", Changed: false}, nil)
		r.run(t, flow.NoChange)
		r.noticeHas(t, flow.MsgNoChange)
		r.notPasted(t, "Fine as it is.")
		r.clipboardBack(t)

		spaces := newRig("Fine.\n")
		spaces.bridge.Answer = answer(hub.Result{Text: "  Fine.  ", Changed: true}, nil)
		spaces.run(t, flow.NoChange)
	})

	t.Run("DSK-17: cut off: Paste anyway pastes", func(t *testing.T) {
		r := newRig("hello world")
		r.bridge.Answer = answer(hub.Result{Text: "Hello wor", Changed: true, Incomplete: true}, nil)
		r.ui.Choices = []int{0}
		r.run(t, flow.Pasted)
		if r.desktop.Doc() != "Hello wor" || r.ui.Dialogs[0].Buttons[0] != "Paste anyway" {
			t.Fatalf("document %q dialogs %v", r.desktop.Doc(), r.ui.Dialogs)
		}
	})

	t.Run("DSK-17: cut off: Copy instead puts it on the clipboard; Cancel does nothing", func(t *testing.T) {
		r := newRig("hello world")
		r.bridge.Answer = answer(hub.Result{Text: "Hello wor", Changed: true, Incomplete: true}, nil)
		r.ui.Choices = []int{1}
		r.run(t, flow.LeftOnClipboard)
		r.notPasted(t, "hello world")
		if r.desktop.Clipboard()["text"] != "Hello wor" {
			t.Fatalf("clipboard %v", r.desktop.Clipboard())
		}

		c := newRig("hello world")
		c.bridge.Answer = answer(hub.Result{Text: "Hello wor", Changed: true, Incomplete: true}, nil)
		c.run(t, flow.Cancelled) // the dialog closed
		c.notPasted(t, "hello world")
		c.clipboardBack(t)
	})

	t.Run("DSK-18: warnings are shown after the paste, in the panel's words", func(t *testing.T) {
		r := newRig("We met on 3 May.")
		r.bridge.Answer = answer(hub.Result{Text: "We met on 4 May.", Changed: true, Warnings: []string{"Check the facts: 4 May"}}, nil)
		r.run(t, flow.Pasted)
		r.noticeHas(t, "Check the facts: 4 May")
	})

	t.Run("DSK-19: no API key: Nib's message with Open settings, which opens the key section", func(t *testing.T) {
		r := newRig("hello")
		r.bridge.Answer = answer(hub.Result{}, &hub.RewriteError{Code: "NO_KEY", Message: "Add your API key to start using Nib.", Section: "key"})
		r.ui.Choices = []int{0}
		r.run(t, flow.Failed)
		if len(r.ui.Dialogs) != 1 || r.ui.Dialogs[0].Text != "Add your API key to start using Nib." || r.ui.Dialogs[0].Buttons[0] != "Open settings" {
			t.Fatalf("dialogs %v", r.ui.Dialogs)
		}
		if len(r.bridge.Opened) != 1 || r.bridge.Opened[0] != "key" {
			t.Fatalf("opened %v", r.bridge.Opened)
		}
		r.notPasted(t, "hello")
		r.clipboardBack(t)
	})

	t.Run("DSK-20: budget hard stop: Open settings at Budget", func(t *testing.T) {
		r := newRig("hello")
		r.bridge.Answer = answer(hub.Result{}, &hub.RewriteError{Code: "BUDGET_EXCEEDED", Message: "You've reached your spending cap.", Section: "budget"})
		r.ui.Choices = []int{0}
		r.run(t, flow.Failed)
		if len(r.bridge.Opened) != 1 || r.bridge.Opened[0] != "budget" || len(r.bridge.Requests) != 1 {
			t.Fatalf("opened %v requests %d", r.bridge.Opened, len(r.bridge.Requests))
		}
	})

	t.Run("DSK-20: budget soft cap: Rewrite anyway sends the confirmation", func(t *testing.T) {
		r := newRig("hello")
		r.bridge.Answer = func(ctx context.Context, req hub.Request, on func(hub.Event)) (hub.Result, error) {
			if !req.ConfirmOverBudget {
				return hub.Result{}, &hub.RewriteError{Code: "BUDGET_EXCEEDED", Message: "You've reached your spending cap.", Section: "budget", CanOverride: true}
			}
			return flowtest.Upper(ctx, req, on)
		}
		r.ui.Choices = []int{0}
		r.run(t, flow.Pasted)
		if len(r.bridge.Requests) != 2 || !r.bridge.Requests[1].ConfirmOverBudget || !strings.HasSuffix(r.ui.Dialogs[0].Text, "Rewrite anyway?") {
			t.Fatalf("requests %+v dialogs %v", r.bridge.Requests, r.ui.Dialogs)
		}

		no := newRig("hello")
		no.bridge.Answer = r.bridge.Answer
		no.run(t, flow.Cancelled)
		if len(no.bridge.Requests) != 1 {
			t.Fatal("sent again")
		}
		no.notPasted(t, "hello")
	})

	t.Run("DSK-22: an API error shows Nib's message; nothing pasted", func(t *testing.T) {
		r := newRig("hello")
		r.bridge.Answer = answer(hub.Result{}, &hub.RewriteError{Code: "RATE_LIMITED", Message: "Claude is busy. Try again in a minute."})
		r.run(t, flow.Failed)
		r.noticeHas(t, "Claude is busy.")
		r.notPasted(t, "hello")
		r.clipboardBack(t)
	})

	t.Run("DSK-24: Custom asks for an instruction and sends it", func(t *testing.T) {
		r := newRig("hello")
		r.ui.Mode = "custom"
		r.ui.Instruction = "  Make it rhyme  "
		r.run(t, flow.Pasted)
		if r.bridge.Requests[0].Mode != "custom" || r.bridge.Requests[0].Instruction != "Make it rhyme" {
			t.Fatalf("request %+v", r.bridge.Requests[0])
		}
	})

	t.Run("DSK-24: Custom cancelled, empty or too long sends nothing", func(t *testing.T) {
		for _, c := range []struct {
			name        string
			cancel      bool
			instruction string
			want        flow.Outcome
		}{
			{"cancelled", true, "", flow.Cancelled},
			{"empty", false, "   ", flow.Cancelled},
			{"too long", false, strings.Repeat("x", 1001), flow.Refused},
		} {
			r := newRig("hello")
			r.ui.Mode = "custom"
			r.ui.AskCancel = c.cancel
			r.ui.Instruction = c.instruction
			r.run(t, c.want)
			if len(r.bridge.Requests) != 0 {
				t.Fatalf("%s: sent", c.name)
			}
			r.clipboardBack(t)
		}
	})

	t.Run("DSK-24: Esc on the mode menu sends nothing", func(t *testing.T) {
		r := newRig("hello")
		r.ui.Mode = ""
		r.run(t, flow.Cancelled)
		if len(r.bridge.Requests) != 0 {
			t.Fatal("sent")
		}
		r.clipboardBack(t)
	})

	t.Run("DSK-25: no browser with Nib: say so; touch neither keys nor the clipboard", func(t *testing.T) {
		r := newRig("hello")
		r.bridge.State = hub.NoBrowser
		r.run(t, flow.NoBrowser)
		r.noticeHas(t, flow.MsgNoBrowser)
		r.untouched(t)
	})

	t.Run("DSK-32: a protocol mismatch says which one to update and touches nothing", func(t *testing.T) {
		for state, part := range map[hub.State]string{
			hub.UpdateHelper: "Get the helper of the same version as Nib: from a run of Nib's Build workflow on GitHub, or build it with helper/packaging.",
			hub.UpdateNib:    "Update Nib to the same version as the helper.",
		} {
			r := newRig("hello")
			r.bridge.State = state
			r.run(t, flow.NoBrowser)
			r.noticeHas(t, part)
			r.noRelease(t)
			r.untouched(t)
		}
	})

	t.Run("DSK-32: a protocol mismatch found mid-rewrite says to use the same version of both, pastes nothing", func(t *testing.T) {
		r := newRig("hello")
		r.bridge.Answer = answer(hub.Result{}, hub.ErrUpdate)
		r.run(t, flow.NoBrowser)
		r.noticeHas(t, "Use the same version of both.")
		r.noRelease(t)
		r.notPasted(t, "hello")
		r.clipboardBack(t)
	})

	t.Run("DSK-29: the connection drops during the rewrite: say so, paste nothing", func(t *testing.T) {
		for _, err := range []error{hub.ErrConnectionLost, hub.ErrNoBrowser} {
			r := newRig("hello")
			r.bridge.Answer = answer(hub.Result{}, err)
			r.run(t, flow.Failed)
			r.noticeHas(t, "The connection to the browser was lost")
			r.notPasted(t, "hello")
			r.clipboardBack(t)
		}
		late := newRig("hello")
		late.bridge.Answer = answer(hub.Result{}, hub.ErrTimeout)
		late.run(t, flow.Failed)
		late.noticeHas(t, "didn't answer in time")
	})

	t.Run("DSK-36: a password field or secure input: read nothing, send no keys", func(t *testing.T) {
		r := newRig("hunter2")
		r.desktop.Password = true
		r.run(t, flow.Refused)
		r.noticeHas(t, "password")
		r.untouched(t)

		s := newRig("hunter2")
		s.desktop.SecureInput = true
		s.run(t, flow.Refused)
		s.noticeHas(t, "Secure input is on")
		s.untouched(t)
	})

	t.Run("DSK-37: an app running as administrator: send no keys, say why", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.Elevated = true
		r.run(t, flow.Refused)
		r.noticeHas(t, "administrator")
		r.untouched(t)
	})

	t.Run("DSK-38: no Accessibility: send no keys, offer System Settings", func(t *testing.T) {
		r := newRig("hello")
		r.desktop.NoAccessibility = true
		r.ui.Choices = []int{0}
		r.run(t, flow.Refused)
		r.untouched(t)
		if r.desktop.SettingsOpened != 1 || r.ui.Dialogs[0].Buttons[0] != "Open System Settings" {
			t.Fatalf("opened %d dialogs %v", r.desktop.SettingsOpened, r.ui.Dialogs)
		}
	})

	t.Run("DSK-36: the window turned into a password field before the paste: no paste", func(t *testing.T) {
		r := newRig("hello")
		r.bridge.Answer = func(ctx context.Context, req hub.Request, on func(hub.Event)) (hub.Result, error) {
			r.desktop.Password = true
			return flowtest.Upper(ctx, req, on)
		}
		r.run(t, flow.LeftOnClipboard)
		r.notPasted(t, "hello")
	})
}
