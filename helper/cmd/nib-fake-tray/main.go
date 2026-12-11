// Command nib-fake-tray is the desktop E2E's tray (docs/PLAN.md task 6b.12):
// the real tray, socket, hub and flow, with the system faked (platformtest):
// an app with a selection, the clipboard, the keyboard and the helper's
// windows. The browser starts the real bridge (nib-helper), which connects to
// this tray's socket, so a rewrite goes through everything but the system.
//
// Playwright drives it with one JSON command per line on stdin and reads one
// JSON event per line on stdout (tests/e2e-desktop/tray.ts). It is a test
// tool: it is never built into a release. It runs only with NIB_HELPER_HOME
// set, so it never touches your own helper's folder.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/itsds/nib/helper/internal/config"
	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/flow/flowtest"
	"github.com/itsds/nib/helper/internal/hub"
	"github.com/itsds/nib/helper/internal/install"
	"github.com/itsds/nib/helper/internal/ipc"
	"github.com/itsds/nib/helper/internal/platform/platformtest"
	"github.com/itsds/nib/helper/internal/tray"
)

// command is one line on stdin. Which fields count depends on Cmd.
type command struct {
	Cmd string `json:"cmd"`

	// desktop: the app in front and its selection.
	Selection   string            `json:"selection"`
	Document    string            `json:"document"`
	Clipboard   map[string]string `json:"clipboard"`
	Password    bool              `json:"password"`
	SecureInput bool              `json:"secureInput"`
	IgnoreKeys  bool              `json:"ignoreKeys"`
	ReadOnly    bool              `json:"readOnly"`
	// Switch: another window is in front when the helper pastes (DSK-15).
	Switch bool `json:"switch"`

	// ui: how the helper's windows are answered.
	Mode        string `json:"mode"`
	Instruction string `json:"instruction"`
	AskCancel   bool   `json:"askCancel"`
	Choices     []int  `json:"choices"`
	// CancelAfterMs: click Cancel in the progress window after this long.
	CancelAfterMs int `json:"cancelAfterMs"`
	// PressAgainAfterMs: press the hotkey again after this long (DSK-04).
	PressAgainAfterMs int `json:"pressAgainAfterMs"`

	// hotkey: NoWait answers "pressed" at once; wait-done waits for the end.
	NoWait bool `json:"noWait"`

	// wait-state: the hub's state to wait for.
	State     string `json:"state"`
	TimeoutMs int    `json:"timeoutMs"`
}

type notice struct {
	Title string `json:"title"`
	Text  string `json:"text"`
}

type dialog struct {
	Title   string   `json:"title"`
	Text    string   `json:"text"`
	Buttons []string `json:"buttons"`
}

type write struct {
	By      string   `json:"by"`
	Marked  bool     `json:"marked"`
	Formats []string `json:"formats"`
}

// result is how a run ended and what it did to the fake desktop.
type result struct {
	Event          string            `json:"event"`
	Outcome        flow.Outcome      `json:"outcome"`
	Document       string            `json:"document"`
	Clipboard      map[string]string `json:"clipboard"`
	Keys           []string          `json:"keys"`
	Pastes         []string          `json:"pastes"`
	Writes         []write           `json:"writes"`
	Notices        []notice          `json:"notices"`
	Dialogs        []dialog          `json:"dialogs"`
	Steps          []string          `json:"steps"`
	Menus          [][]string        `json:"menus"`
	Asked          []string          `json:"asked"`
	SettingsOpened int               `json:"settingsOpened"`
}

type status struct {
	Event    string   `json:"event"`
	State    string   `json:"state"`
	Browser  string   `json:"browser"`
	Browsers int      `json:"browsers"`
	MaxChars int      `json:"maxChars"`
	Modes    []string `json:"modes"`
	Line     string   `json:"line"`
	Hotkey   string   `json:"hotkey"`
}

// driver runs the commands against the tray.
type driver struct {
	out  *json.Encoder
	outM sync.Mutex
	fake *platformtest.Fake
	app  *tray.App
	done chan flow.Outcome
}

func stateName(s hub.State) string {
	switch s {
	case hub.Ready:
		return "ready"
	case hub.UpdateHelper:
		return "update-helper"
	case hub.UpdateNib:
		return "update-nib"
	}
	return "no-browser"
}

func (t *driver) emit(v any) {
	t.outM.Lock()
	defer t.outM.Unlock()
	_ = t.out.Encode(v)
}

func (t *driver) fail(text string) {
	t.emit(map[string]string{"event": "error", "error": text})
}

// desktop puts a new app in front, with its selection.
func (t *driver) desktop(c command) {
	d := flowtest.NewDesktop(c.Selection)
	if c.Document != "" {
		d.Document = c.Document
	}
	if c.Clipboard != nil {
		d.SetClipboard(c.Clipboard)
		d.Writes = nil
	}
	d.Password, d.SecureInput = c.Password, c.SecureInput
	d.IgnoreKeys, d.ReadOnly = c.IgnoreKeys, c.ReadOnly
	if c.Switch {
		d.SwitchedTo = d.Window + 1
	}
	t.fake.Desktop = d
	t.emit(map[string]string{"event": "ok"})
}

// ui scripts the helper's windows for the next run.
func (t *driver) ui(c command) {
	u := &flowtest.UI{Mode: c.Mode, Instruction: c.Instruction, AskCancel: c.AskCancel, Choices: c.Choices}
	cancelAfter := time.Duration(c.CancelAfterMs) * time.Millisecond
	pressAfter := time.Duration(c.PressAgainAfterMs) * time.Millisecond
	u.OnProgress = func(cancel func()) {
		t.emit(map[string]string{"event": "progress"})
		if c.CancelAfterMs > 0 {
			time.AfterFunc(cancelAfter, cancel)
		}
		if c.PressAgainAfterMs > 0 {
			time.AfterFunc(pressAfter, func() { t.fake.Press() })
		}
	}
	t.fake.UI = u
	t.emit(map[string]string{"event": "ok"})
}

// report is how the run ended. The run is over, so nothing else touches the
// fake desktop and windows while it is read.
func (t *driver) report(outcome flow.Outcome) result {
	d, u := t.fake.Desktop, t.fake.UI
	r := result{
		Event: "done", Outcome: outcome, Document: d.Doc(), Clipboard: d.Clipboard(),
		Keys: list(d.Keys), Pastes: list(d.Pastes), Steps: list(u.Steps),
		Asked: list(u.Asked), SettingsOpened: d.SettingsOpened,
		Writes: []write{}, Notices: []notice{}, Dialogs: []dialog{}, Menus: [][]string{},
	}
	for _, w := range d.Writes {
		r.Writes = append(r.Writes, write{By: w.By, Marked: w.Marked, Formats: slices.Sorted(maps.Keys(w.Content))})
	}
	for _, n := range u.Notices {
		r.Notices = append(r.Notices, notice{n.Title, n.Text})
	}
	for _, dl := range u.Dialogs {
		r.Dialogs = append(r.Dialogs, dialog{dl.Title, dl.Text, dl.Buttons})
	}
	for _, menu := range u.Menus {
		labels := []string{}
		for _, mode := range menu {
			labels = append(labels, mode.Label)
		}
		r.Menus = append(r.Menus, labels)
	}
	return r
}

// list is a copy that is never null in JSON.
func list(s []string) []string { return append([]string{}, s...) }

func (t *driver) waitDone(timeout time.Duration) {
	select {
	case outcome := <-t.done:
		t.emit(t.report(outcome))
	case <-time.After(timeout):
		t.fail("the run didn't end in time")
	}
}

func (t *driver) status() status {
	s := t.app.Hub().Status()
	modes := []string{}
	for _, mode := range s.Welcome.Modes {
		modes = append(modes, mode.ID)
	}
	return status{
		Event: "status", State: stateName(s.State), Browser: s.Browser, Browsers: s.Browsers,
		MaxChars: s.Welcome.MaxChars, Modes: modes, Line: t.app.Status(), Hotkey: t.app.HotkeyLine(),
	}
}

func (t *driver) waitState(c command) {
	deadline := time.Now().Add(time.Duration(c.TimeoutMs) * time.Millisecond)
	for {
		s := t.status()
		if s.State == c.State {
			t.emit(s)
			return
		}
		if time.Now().After(deadline) {
			t.fail("the hub is " + s.State + ", not " + c.State)
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
}

func timeout(ms int) time.Duration {
	if ms <= 0 {
		return 60 * time.Second
	}
	return time.Duration(ms) * time.Millisecond
}

// handle runs one command. It reports false for quit.
func (t *driver) handle(c command) bool {
	switch c.Cmd {
	case "desktop":
		t.desktop(c)
	case "ui":
		t.ui(c)
	case "hotkey":
		if !t.fake.Press() {
			t.fail("no hotkey is registered")
			return true
		}
		if c.NoWait {
			t.emit(map[string]string{"event": "pressed"})
			return true
		}
		t.waitDone(timeout(c.TimeoutMs))
	case "wait-done":
		t.waitDone(timeout(c.TimeoutMs))
	case "status":
		t.emit(t.status())
	case "wait-state":
		c.TimeoutMs = int(timeout(c.TimeoutMs) / time.Millisecond)
		t.waitState(c)
	case "open-settings":
		t.fake.UI = &flowtest.UI{}
		t.app.OpenSettings()
		notices := []notice{}
		for _, n := range t.fake.UI.Notices {
			notices = append(notices, notice{n.Title, n.Text})
		}
		t.emit(map[string]any{"event": "ok", "notices": notices})
	case "quit":
		return false
	default:
		t.fail("unknown command " + c.Cmd)
	}
	return true
}

func run() error {
	home := os.Getenv(config.HomeEnv)
	if home == "" {
		return errors.New(config.HomeEnv + " must be set: the fake tray never uses your own helper's folder")
	}
	sock, err := ipc.SocketPath()
	if err != nil {
		return err
	}
	fake := platformtest.New()
	done := make(chan flow.Outcome, 4)
	// The tray speaks as on Windows (Ctrl+V, Ctrl+Alt+Space); Set up isn't used here.
	app := &tray.App{
		P: fake, GOOS: "windows", Timing: flow.DefaultTiming,
		Install: install.Options{GOOS: "linux", Dir: home},
		Listen:  func() (net.Listener, error) { return ipc.Listen(sock) },
		Done:    func(o flow.Outcome) { done <- o },
	}
	if err := app.Start(); err != nil {
		return err
	}
	defer app.Stop()

	t := &driver{out: json.NewEncoder(os.Stdout), fake: fake, app: app, done: done}
	t.emit(map[string]string{"event": "listening", "socket": sock})
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 0, 1<<20), 4<<20)
	for scanner.Scan() {
		var c command
		if err := json.Unmarshal(scanner.Bytes(), &c); err != nil {
			t.fail("not a command: " + err.Error())
			continue
		}
		if !t.handle(c) {
			break
		}
	}
	t.emit(map[string]string{"event": "bye"})
	return nil
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "nib-fake-tray:", err)
		os.Exit(1)
	}
}
