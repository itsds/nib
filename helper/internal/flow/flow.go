// Package flow is what happens when you press the helper's hotkey (docs/PLAN.md,
// Phase 6b, design point 5): copy the selection, put your clipboard back, ask
// for a mode, rewrite it through the extension, paste the rewrite and put your
// clipboard back again. The system's calls are behind the interfaces below,
// so every step is tested with fakes (`flowtest`), on any computer.
//
// Privacy (PLAN 3.10 rule 14): the text lives in this function's variables for
// one rewrite. Nothing here writes it anywhere or logs it.
package flow

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf16"

	"github.com/itsds/nib/helper/internal/hub"
	"github.com/itsds/nib/helper/internal/protocol"
)

// Window names a window the way the system does (a handle on Windows, a
// process and window number on macOS). 0 is none.
type Window uint64

// Foreground is what the helper can tell about the window you're in.
type Foreground struct {
	Window Window
	// Self: one of the helper's own windows or menus.
	Self bool
	// Password: the focused field is a password field (DSK-36).
	Password bool
	// SecureInput: macOS secure input is on (DSK-36).
	SecureInput bool
	// Elevated: Windows: the app runs as administrator and the helper
	// doesn't, so Windows would drop the helper's keys (DSK-37).
	Elevated bool
}

// System is the keyboard and the windows.
type System interface {
	Foreground() Foreground
	// Accessibility: macOS: the helper may send keys. Always true on Windows.
	Accessibility() bool
	OpenAccessibilitySettings()
	// ModifiersHeld: Ctrl, Alt, Shift, Win or Cmd is down (DSK-12).
	ModifiersHeld() bool
	// SendCopy and SendPaste press Ctrl+C and Ctrl+V (Cmd on a Mac).
	SendCopy() error
	SendPaste() error
	// Activate brings a window to the front; false when it is gone.
	Activate(Window) bool
}

// ErrBusy: another program has the clipboard open (DSK-10).
var ErrBusy = errors.New("flow: the clipboard is busy")

// Snapshot is a clipboard's whole content, every format, in memory only.
type Snapshot any

// Clipboard is the system clipboard. Every write the helper makes is marked
// so clipboard history and sync leave it out (DSK-11).
type Clipboard interface {
	Save() (Snapshot, error)
	Restore(Snapshot) error
	// Seq changes each time the clipboard changes.
	Seq() uint64
	// Text is the plain text on the clipboard, "" if none.
	Text() (string, error)
	// Offer puts text on the clipboard so the helper sees an app read it
	// (DSK-13); read is closed on the first read by another app.
	Offer(text string) (read <-chan struct{}, err error)
	// Put puts text on the clipboard to stay.
	Put(text string) error
}

// UI is the helper's windows. Each call that waits closes when ctx ends.
type UI interface {
	// ChooseMode shows the modes at the pointer; "" when you cancel.
	ChooseMode(ctx context.Context, modes []protocol.Mode) string
	// Ask asks for a line of text, starting with initial; ok is false when
	// you cancel.
	Ask(ctx context.Context, title, label, initial string) (text string, ok bool)
	// Choose shows a message with buttons; the button's index, or -1.
	Choose(ctx context.Context, title, text string, buttons []string) int
	// Progress shows a small window with Cancel (and Esc) until Close.
	Progress(text string, cancel func()) Progress
	// Notify shows a message that goes by itself.
	Notify(title, text string)
}

// Progress is the window shown while the rewrite runs.
type Progress interface {
	Update(text string)
	Close()
}

// Bridge is the hub: the browser with Nib.
type Bridge interface {
	Status() hub.Status
	Rewrite(ctx context.Context, req hub.Request, onEvent func(hub.Event)) (hub.Result, error)
	OpenOptions(section string) error
}

// Timing is how long each step waits. Tests make it short.
type Timing struct {
	Poll         time.Duration
	ModifierWait time.Duration
	CopyWait     time.Duration
	BusyWait     time.Duration
	PasteWait    time.Duration
	RestoreDelay time.Duration
}

// DefaultTiming is the one in docs/PLAN.md.
var DefaultTiming = Timing{
	Poll:         20 * time.Millisecond,
	ModifierWait: time.Second,
	CopyWait:     1500 * time.Millisecond,
	BusyWait:     time.Second,
	PasteWait:    2 * time.Second,
	RestoreDelay: 300 * time.Millisecond,
}

// Outcome is how a run ended, for tests and the fake tray.
type Outcome string

const (
	Pasted          Outcome = "pasted"
	LeftOnClipboard Outcome = "left-on-clipboard"
	NoChange        Outcome = "no-change"
	Cancelled       Outcome = "cancelled"
	NothingSelected Outcome = "nothing-selected"
	TooLong         Outcome = "too-long"
	Refused         Outcome = "refused"
	NoBrowser       Outcome = "no-browser"
	Busy            Outcome = "busy"
	Failed          Outcome = "failed"
	Ignored         Outcome = "ignored"
)

// Flow is one hotkey's work, with everything it needs.
type Flow struct {
	System    System
	Clipboard Clipboard
	UI        UI
	Bridge    Bridge
	Timing    Timing
	// Mac: the words say Cmd, not Ctrl.
	Mac bool
}

func (f *Flow) sleep(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

// busy runs a clipboard call again while the clipboard is busy, up to
// BusyWait (DSK-10).
func busy[T any](ctx context.Context, f *Flow, call func() (T, error)) (T, error) {
	deadline := time.Now().Add(f.Timing.BusyWait)
	for {
		value, err := call()
		if !errors.Is(err, ErrBusy) || time.Now().After(deadline) {
			return value, err
		}
		if !f.sleep(ctx, f.Timing.Poll) {
			return value, ctx.Err()
		}
	}
}

func (f *Flow) restore(snapshot Snapshot) error {
	_, err := busy(context.Background(), f, func() (struct{}, error) {
		return struct{}{}, f.Clipboard.Restore(snapshot)
	})
	return err
}

func (f *Flow) put(text string) error {
	_, err := busy(context.Background(), f, func() (struct{}, error) {
		return struct{}{}, f.Clipboard.Put(text)
	})
	return err
}

// Length counts as JavaScript does (UTF-16), like the extension's limit.
func Length(text string) int { return len(utf16.Encode([]rune(text))) }

// Run does one hotkey press from start to end.
func (f *Flow) Run(ctx context.Context) Outcome {
	// Note the window you're in, and refuse what the helper mustn't touch.
	fg := f.System.Foreground()
	switch {
	case fg.Self:
		return Ignored
	case fg.Password:
		f.UI.Notify(titleNotRead, msgPassword)
		return Refused
	case fg.SecureInput:
		f.UI.Notify(titleNotRead, msgSecureInput)
		return Refused
	case fg.Elevated:
		f.UI.Notify(titleNotRead, msgElevated)
		return Refused
	case !f.System.Accessibility():
		if f.UI.Choose(ctx, titleAccessibility, msgAccessibility, buttonsAccessibility) == 0 {
			f.System.OpenAccessibilitySettings()
		}
		return Refused
	}

	// No browser: say so and touch nothing (DSK-25, DSK-32).
	status := f.Bridge.Status()
	switch status.State {
	case hub.NoBrowser:
		f.UI.Notify(titleNoBrowser, msgNoBrowser)
		return NoBrowser
	case hub.UpdateHelper:
		f.UI.Notify(titleUpdate, msgUpdateHelper)
		return NoBrowser
	case hub.UpdateNib:
		f.UI.Notify(titleUpdate, msgUpdateNib)
		return NoBrowser
	}

	// Let go of the hotkey's keys first, or the app gets Ctrl+Alt+C (DSK-12).
	released := time.Now().Add(f.Timing.ModifierWait)
	for f.System.ModifiersHeld() {
		if time.Now().After(released) {
			f.UI.Notify(titleNotRead, msgKeysHeld)
			return Refused
		}
		if !f.sleep(ctx, f.Timing.Poll) {
			return Cancelled
		}
	}

	text, outcome := f.copySelection(ctx)
	if outcome != "" {
		return outcome
	}

	// Rewrite the text without its outer spaces and line breaks, and keep
	// them around the rewrite: a paragraph mark selected in Word stays.
	core := strings.TrimFunc(text, unicode.IsSpace)
	lead := text[:strings.Index(text, core)]
	trail := text[len(lead)+len(core):]
	if core == "" {
		f.UI.Notify(titleNothing, msgNothingSelected)
		return NothingSelected
	}
	limit := status.Welcome.MaxChars
	if limit <= 0 || limit > protocol.MaxRewriteChars {
		limit = protocol.MaxRewriteChars
	}
	if n := Length(core); n > limit {
		f.UI.Notify(titleTooLong, tooLong(n, limit))
		return TooLong
	}

	// The mode, and for Custom an instruction (DSK-24).
	mode := f.UI.ChooseMode(ctx, status.Welcome.Modes)
	if mode == "" || ctx.Err() != nil {
		return Cancelled
	}
	req := hub.Request{Mode: mode, Text: core}
	if mode == "custom" {
		instruction, ok := f.UI.Ask(ctx, titleCustom, labelCustom, "")
		instruction = strings.TrimSpace(instruction)
		if !ok || instruction == "" || ctx.Err() != nil {
			return Cancelled
		}
		if Length(instruction) > protocol.MaxInstructionChars {
			f.UI.Notify(titleCustom, msgInstructionTooLong)
			return Refused
		}
		req.Instruction = instruction
	}

	result, outcome := f.rewrite(ctx, req, modeLabel(status.Welcome.Modes, mode))
	if outcome != "" {
		return outcome
	}

	rewrite := lead + strings.TrimFunc(result.Text, unicode.IsSpace) + trail
	if !result.Changed || rewrite == text {
		f.UI.Notify(titleDone, msgNoChange)
		return NoChange
	}
	if result.Incomplete {
		// Cut off (DSK-17): ask; the dialog closing is a cancel.
		switch f.UI.Choose(ctx, titleIncomplete, msgIncomplete, buttonsIncomplete) {
		case 0:
		case 1:
			return f.leave(rewrite, f.copied(), result.Warnings)
		default:
			return Cancelled
		}
	}

	// From here on the paste is under way: a cancel no longer stops it, so
	// your clipboard always comes back.
	return f.paste(fg.Window, rewrite, result.Warnings)
}

// copySelection copies the selection and puts your clipboard back right away
// (DSK-06, DSK-08, DSK-10).
func (f *Flow) copySelection(ctx context.Context) (string, Outcome) {
	saved, err := busy(ctx, f, f.Clipboard.Save)
	if err != nil {
		if ctx.Err() != nil {
			return "", Cancelled
		}
		f.UI.Notify(titleBusy, msgBusy)
		return "", Busy
	}
	before := f.Clipboard.Seq()
	if err := f.System.SendCopy(); err != nil {
		f.UI.Notify(titleNotRead, msgKeysBlocked)
		return "", Failed
	}
	deadline := time.Now().Add(f.Timing.CopyWait)
	for f.Clipboard.Seq() == before {
		if time.Now().After(deadline) {
			// Nothing was copied, so your clipboard is untouched.
			f.UI.Notify(titleNothing, msgNothingSelected)
			return "", NothingSelected
		}
		if !f.sleep(ctx, f.Timing.Poll) {
			return "", Cancelled
		}
	}
	text, readErr := busy(ctx, f, f.Clipboard.Text)
	if err := f.restore(saved); err != nil {
		f.UI.Notify(titleBusy, msgNotRestored)
		return "", Busy
	}
	if readErr != nil {
		if ctx.Err() != nil {
			return "", Cancelled
		}
		f.UI.Notify(titleBusy, msgBusy)
		return "", Busy
	}
	// Windows ends lines with \r\n; the extension counts \n.
	return strings.ReplaceAll(text, "\r\n", "\n"), ""
}

// rewrite asks the extension, with the progress window, and handles its
// answers (DSK-04, DSK-19–DSK-22, DSK-29).
func (f *Flow) rewrite(ctx context.Context, req hub.Request, label string) (hub.Result, Outcome) {
	for {
		runCtx, cancel := context.WithCancel(ctx)
		progress := f.UI.Progress(progressText(label), cancel)
		result, err := f.Bridge.Rewrite(runCtx, req, func(event hub.Event) {
			if event.Thinking {
				progress.Update(progressThinking)
			} else {
				progress.Update(progressWriting(event.Chars))
			}
		})
		progress.Close()
		cancelled := runCtx.Err() != nil
		cancel()
		if err == nil {
			if cancelled {
				// Cancelled as the answer came: paste nothing.
				return hub.Result{}, Cancelled
			}
			return result, ""
		}
		var nib *hub.RewriteError
		switch {
		case cancelled || errors.Is(err, context.Canceled):
			return hub.Result{}, Cancelled
		case errors.As(err, &nib):
			if nib.CanOverride && !req.ConfirmOverBudget {
				if f.UI.Choose(ctx, titleNib, nib.Message+"\n\n"+msgRewriteAnyway, buttonsOverride) != 0 {
					return hub.Result{}, Cancelled
				}
				req.ConfirmOverBudget = true
				continue
			}
			if nib.Section != "" {
				if f.UI.Choose(ctx, titleNib, nib.Message, buttonsSettings) == 0 {
					_ = f.Bridge.OpenOptions(nib.Section)
				}
				return hub.Result{}, Failed
			}
			f.UI.Notify(titleNib, nib.Message)
			return hub.Result{}, Failed
		case errors.Is(err, hub.ErrUpdate):
			f.UI.Notify(titleUpdate, msgUpdateEither)
			return hub.Result{}, NoBrowser
		case errors.Is(err, hub.ErrNoBrowser), errors.Is(err, hub.ErrConnectionLost):
			f.UI.Notify(titleNib, msgLost)
			return hub.Result{}, Failed
		case errors.Is(err, hub.ErrTimeout):
			f.UI.Notify(titleNib, msgTimeout)
			return hub.Result{}, Failed
		default:
			f.UI.Notify(titleNib, msgLost)
			return hub.Result{}, Failed
		}
	}
}

// paste goes back to your window, pastes, and puts your clipboard back once
// the app read the rewrite (DSK-13, DSK-14, DSK-15).
func (f *Flow) paste(window Window, rewrite string, warnings []string) Outcome {
	ctx := context.Background()
	if window == 0 || !f.System.Activate(window) {
		return f.leave(rewrite, f.switched(), warnings)
	}
	now := f.System.Foreground()
	if now.Window != window || now.Self {
		return f.leave(rewrite, f.switched(), warnings)
	}
	if now.Password || now.SecureInput || now.Elevated || !f.System.Accessibility() {
		return f.leave(rewrite, f.copied(), warnings)
	}
	released := time.Now().Add(f.Timing.ModifierWait)
	for f.System.ModifiersHeld() && time.Now().Before(released) {
		f.sleep(ctx, f.Timing.Poll)
	}

	saved, err := busy(ctx, f, f.Clipboard.Save)
	if err != nil {
		f.UI.Notify(titleBusy, msgBusy)
		return Busy
	}
	read, err := busy(ctx, f, func() (<-chan struct{}, error) { return f.Clipboard.Offer(rewrite) })
	if err != nil {
		_ = f.restore(saved)
		f.UI.Notify(titleBusy, msgBusy)
		return Busy
	}
	if err := f.System.SendPaste(); err != nil {
		return f.leave(rewrite, f.notPasted(), warnings)
	}
	timer := time.NewTimer(f.Timing.PasteWait)
	defer timer.Stop()
	select {
	case <-read:
		// The app took it; let it finish pasting, then your clipboard.
		f.sleep(ctx, f.Timing.RestoreDelay)
		if err := f.restore(saved); err != nil {
			f.UI.Notify(titleBusy, msgNotRestored)
		}
		f.warn(warnings, "")
		return Pasted
	case <-timer.C:
		return f.leave(rewrite, f.notPasted(), warnings)
	}
}

// leave puts the rewrite on the clipboard to stay, and says so.
func (f *Flow) leave(rewrite, message string, warnings []string) Outcome {
	if err := f.put(rewrite); err != nil {
		f.UI.Notify(titleBusy, msgBusy)
		return Busy
	}
	f.warn(warnings, message)
	return LeftOnClipboard
}

// warn shows the review's warnings in the panel's words (DSK-18), after a
// message if there is one.
func (f *Flow) warn(warnings []string, message string) {
	lines := make([]string, 0, len(warnings)+1)
	if message != "" {
		lines = append(lines, message)
	}
	lines = append(lines, warnings...)
	if len(lines) > 0 {
		f.UI.Notify(titleDone, strings.Join(lines, "\n"))
	}
}

func modeLabel(modes []protocol.Mode, id string) string {
	for _, m := range modes {
		if m.ID == id {
			return strings.TrimSuffix(m.Label, "…")
		}
	}
	return id
}

// Runner starts a flow for each press of the hotkey. A press while one runs
// cancels it, whatever it shows (DSK-04, DSK-05): never two at once.
type Runner struct {
	// New makes the flow for one press.
	New func() *Flow
	// Done, if set, hears how each run ended.
	Done func(Outcome)

	mu     sync.Mutex
	cancel context.CancelFunc
}

// Hotkey is the hotkey being pressed. It reports whether a run started.
func (r *Runner) Hotkey() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.cancel != nil {
		r.cancel()
		return false
	}
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel = cancel
	go func() {
		outcome := r.New().Run(ctx)
		r.mu.Lock()
		r.cancel = nil
		r.mu.Unlock()
		cancel()
		if r.Done != nil {
			r.Done(outcome)
		}
	}()
	return true
}

// Running reports whether a flow runs now.
func (r *Runner) Running() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.cancel != nil
}
