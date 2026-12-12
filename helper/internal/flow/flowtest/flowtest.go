// Package flowtest fakes the desktop for the flow: an app with a selection,
// the clipboard, the keyboard, the helper's windows and the browser. The flow's
// tests use it, and so does the scripted tray of the desktop E2E
// (cmd/nib-fake-tray), with the real hub in place of Bridge.
package flowtest

import (
	"context"
	"maps"
	"strings"
	"sync"

	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/hub"
	"github.com/itsds/nib/helper/internal/protocol"
)

// Content is what the clipboard holds: format → data.
type Content map[string]string

// Write is a write to the clipboard, and who made it.
type Write struct {
	// By is "app" (its own copy) or "helper".
	By string
	// Marked: left out of clipboard history and sync (DSK-11).
	Marked  bool
	Content Content
}

// Desktop is the app in front, the keyboard and the clipboard.
type Desktop struct {
	mu sync.Mutex

	// The app in front, and the text that is selected in it. Document is
	// the app's whole text; a paste replaces Selection in it.
	Window    flow.Window
	Document  string
	Selection string
	// Facts about it.
	Self, Password, SecureInput, Elevated bool
	NoAccessibility                       bool
	// HeldPolls: ModifiersHeld says yes this many times (DSK-12).
	HeldPolls int
	// IgnoreKeys: the app ignores the helper's keys (DSK-14, and DSK-06
	// for the copy). ReadOnly: it ignores only the paste.
	IgnoreKeys, ReadOnly bool
	// BusyCalls: the next clipboard calls say it is busy (DSK-10).
	BusyCalls int
	// Gone: the window was closed; Activate fails (DSK-15). SwitchedTo:
	// another window is in front after Activate.
	Gone       bool
	SwitchedTo flow.Window
	// SettingsOpened counts OpenAccessibilitySettings.
	SettingsOpened int

	clip    Content
	seq     uint64
	offered chan struct{}
	pending string
	// Keys are the keys sent, in order: "copy", "paste".
	Keys []string
	// Writes are the clipboard's writes, in order.
	Writes []Write
	// Pastes are what each paste put into the app.
	Pastes []string
	// HeldChecks counts ModifiersHeld calls.
	HeldChecks int
}

// NewDesktop is an app in front with this text, all of it selected, and a
// clipboard that holds rich text you copied earlier.
func NewDesktop(selection string) *Desktop {
	return &Desktop{
		Window:    1,
		Document:  selection,
		Selection: selection,
		clip:      Content{"text": "what you copied", "html": "<b>what you copied</b>", "image": "PNG"},
		seq:       1,
	}
}

// SetClipboard puts something on the clipboard, as another app would.
func (d *Desktop) SetClipboard(c Content) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.clip = maps.Clone(c)
	d.seq++
	d.Writes = append(d.Writes, Write{By: "app", Content: maps.Clone(c)})
}

// Clipboard is what the clipboard holds now. A pending offer is rendered.
func (d *Desktop) Clipboard() Content {
	d.mu.Lock()
	defer d.mu.Unlock()
	return maps.Clone(d.clip)
}

// Doc is the app's document now.
func (d *Desktop) Doc() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.Document
}

// --- flow.System ---

func (d *Desktop) Foreground() flow.Foreground {
	d.mu.Lock()
	defer d.mu.Unlock()
	return flow.Foreground{Window: d.Window, Self: d.Self, Password: d.Password, SecureInput: d.SecureInput, Elevated: d.Elevated}
}

func (d *Desktop) Accessibility() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return !d.NoAccessibility
}

func (d *Desktop) OpenAccessibilitySettings() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.SettingsOpened++
}

func (d *Desktop) ModifiersHeld() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.HeldChecks++
	if d.HeldPolls > 0 {
		d.HeldPolls--
		return true
	}
	return false
}

func (d *Desktop) SendCopy() error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.Keys = append(d.Keys, "copy")
	if d.IgnoreKeys || d.Selection == "" {
		return nil
	}
	// The app puts the selection in several formats, as Word does.
	c := Content{"text": d.Selection, "html": "<p>" + d.Selection + "</p>"}
	d.clip = c
	d.seq++
	d.Writes = append(d.Writes, Write{By: "app", Content: maps.Clone(c)})
	return nil
}

func (d *Desktop) SendPaste() error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.Keys = append(d.Keys, "paste")
	if d.IgnoreKeys || d.ReadOnly {
		return nil
	}
	text := d.clip["text"]
	if d.offered != nil {
		text = d.pending
		d.clip = Content{"text": text}
		close(d.offered)
		d.offered = nil
	}
	if text == "" {
		return nil
	}
	if i := strings.Index(d.Document, d.Selection); i >= 0 && d.Selection != "" {
		d.Document = d.Document[:i] + text + d.Document[i+len(d.Selection):]
	} else {
		d.Document += text
	}
	d.Selection = ""
	d.Pastes = append(d.Pastes, text)
	return nil
}

func (d *Desktop) Activate(w flow.Window) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.Gone || w != d.Window {
		return false
	}
	if d.SwitchedTo != 0 {
		d.Window = d.SwitchedTo
	}
	return true
}

// --- flow.Clipboard ---

func (d *Desktop) busy() bool {
	if d.BusyCalls > 0 {
		d.BusyCalls--
		return true
	}
	return false
}

func (d *Desktop) Save() (flow.Snapshot, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.busy() {
		return nil, flow.ErrBusy
	}
	return maps.Clone(d.clip), nil
}

func (d *Desktop) Restore(s flow.Snapshot) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.busy() {
		return flow.ErrBusy
	}
	d.drop()
	c, _ := s.(Content)
	d.clip = maps.Clone(c)
	d.seq++
	d.Writes = append(d.Writes, Write{By: "helper", Marked: true, Content: maps.Clone(c)})
	return nil
}

func (d *Desktop) Seq() uint64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.seq
}

func (d *Desktop) Text() (string, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.busy() {
		return "", flow.ErrBusy
	}
	return d.clip["text"], nil
}

// drop forgets an offer nobody read.
func (d *Desktop) drop() {
	d.offered = nil
	d.pending = ""
}

func (d *Desktop) Offer(text string) (<-chan struct{}, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.busy() {
		return nil, flow.ErrBusy
	}
	d.drop()
	read := make(chan struct{})
	d.offered = read
	d.pending = text
	d.clip = Content{"text": text}
	d.seq++
	d.Writes = append(d.Writes, Write{By: "helper", Marked: true, Content: Content{"text": text}})
	return read, nil
}

func (d *Desktop) Put(text string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.busy() {
		return flow.ErrBusy
	}
	d.drop()
	d.clip = Content{"text": text}
	d.seq++
	d.Writes = append(d.Writes, Write{By: "helper", Marked: true, Content: Content{"text": text}})
	return nil
}

// Wait is a ChooseMode answer that keeps the menu open until the run is
// cancelled (DSK-05).
const Wait = "\x00wait"

// Notice is a message the helper showed.
type Notice struct{ Title, Text string }

// Dialog is a question the helper asked.
type Dialog struct {
	Title, Text string
	Buttons     []string
}

// UI answers the helper's windows from a script and records them.
type UI struct {
	mu sync.Mutex

	// Mode is the menu's answer ("" cancels, Wait waits for a cancel).
	Mode string
	// Instruction and AskCancel answer Custom's question.
	Instruction string
	AskCancel   bool
	// Choices answer Choose in order; past the end, -1 (closed).
	Choices []int
	// OnProgress runs when the progress window opens, with its Cancel.
	OnProgress func(cancel func())

	Menus   [][]protocol.Mode
	Asked   []string
	Dialogs []Dialog
	Notices []Notice
	Steps   []string
	// Open counts progress windows not closed.
	Open int
}

func (u *UI) ChooseMode(ctx context.Context, modes []protocol.Mode) string {
	u.mu.Lock()
	u.Menus = append(u.Menus, modes)
	mode := u.Mode
	u.mu.Unlock()
	if mode == Wait {
		<-ctx.Done()
		return ""
	}
	return mode
}

func (u *UI) Ask(ctx context.Context, title, label, initial string) (string, bool) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.Asked = append(u.Asked, label)
	if u.AskCancel {
		return "", false
	}
	return u.Instruction, true
}

func (u *UI) Choose(ctx context.Context, title, text string, buttons []string) int {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.Dialogs = append(u.Dialogs, Dialog{title, text, buttons})
	if len(u.Choices) == 0 {
		return -1
	}
	choice := u.Choices[0]
	u.Choices = u.Choices[1:]
	return choice
}

type progress struct{ u *UI }

func (p progress) Update(text string) {
	p.u.mu.Lock()
	defer p.u.mu.Unlock()
	p.u.Steps = append(p.u.Steps, text)
}

func (p progress) Close() {
	p.u.mu.Lock()
	defer p.u.mu.Unlock()
	p.u.Open--
}

func (u *UI) Progress(text string, cancel func()) flow.Progress {
	u.mu.Lock()
	u.Steps = append(u.Steps, text)
	u.Open++
	on := u.OnProgress
	u.mu.Unlock()
	if on != nil {
		on(cancel)
	}
	return progress{u}
}

func (u *UI) Notify(title, text string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	u.Notices = append(u.Notices, Notice{title, text})
}

// MenusShown counts the mode menus shown so far.
func (u *UI) MenusShown() int {
	u.mu.Lock()
	defer u.mu.Unlock()
	return len(u.Menus)
}

// LastNotice is the last message shown, or "".
func (u *UI) LastNotice() string {
	u.mu.Lock()
	defer u.mu.Unlock()
	if len(u.Notices) == 0 {
		return ""
	}
	return u.Notices[len(u.Notices)-1].Text
}

// Modes are the extension's modes, as its `welcome` gives them.
func Modes() []protocol.Mode {
	labels := map[string]string{
		"fix": "Fix only", "polish": "Polish", "professional": "Professional", "friendly": "Friendly",
		"concise": "Concise", "simplify": "Simplify", "custom": "Custom…",
	}
	modes := make([]protocol.Mode, 0, len(protocol.Modes))
	for _, id := range protocol.Modes {
		modes = append(modes, protocol.Mode{ID: id, Label: labels[id]})
	}
	return modes
}

// Bridge is a browser with Nib that answers from a function.
type Bridge struct {
	mu sync.Mutex

	State  hub.State
	Answer func(ctx context.Context, req hub.Request, onEvent func(hub.Event)) (hub.Result, error)

	Requests []hub.Request
	Opened   []string
}

func (b *Bridge) Status() hub.Status {
	b.mu.Lock()
	defer b.mu.Unlock()
	return hub.Status{
		State: b.State, Browser: "chrome", Browsers: 1,
		Welcome: protocol.Welcome{Protocol: protocol.Version, MaxChars: protocol.MaxRewriteChars, Modes: Modes()},
	}
}

func (b *Bridge) Rewrite(ctx context.Context, req hub.Request, onEvent func(hub.Event)) (hub.Result, error) {
	b.mu.Lock()
	b.Requests = append(b.Requests, req)
	answer := b.Answer
	b.mu.Unlock()
	if answer == nil {
		return Upper(ctx, req, onEvent)
	}
	return answer(ctx, req, onEvent)
}

func (b *Bridge) OpenOptions(section string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.Opened = append(b.Opened, section)
	return nil
}

// Upper is a rewrite that upper-cases the text, as a model might change it.
func Upper(ctx context.Context, req hub.Request, onEvent func(hub.Event)) (hub.Result, error) {
	if onEvent != nil {
		onEvent(hub.Event{Thinking: true})
		onEvent(hub.Event{Chars: len(req.Text)})
	}
	text := strings.ToUpper(req.Text)
	return hub.Result{Text: text, Changed: text != req.Text}, nil
}
