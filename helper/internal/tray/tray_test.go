package tray

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/itsds/nib/helper/internal/config"
	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/hotkey"
	"github.com/itsds/nib/helper/internal/install"
	"github.com/itsds/nib/helper/internal/ipc"
	"github.com/itsds/nib/helper/internal/platform/platformtest"
)

func newFake() *platformtest.Fake { return platformtest.New() }

func newApp(t *testing.T, p *platformtest.Fake) *App {
	t.Helper()
	// Short: macOS allows socket paths of at most 104 bytes, and t.TempDir's
	// names there are longer.
	dir, err := os.MkdirTemp("", "nib")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	t.Setenv(config.HomeEnv, dir)
	sock := filepath.Join(dir, "helper.sock")
	return &App{
		P: p, GOOS: "windows", Timing: flow.DefaultTiming,
		Install: install.Options{GOOS: "windows", Exe: filepath.Join(dir, "nib-helper.exe"), Dir: dir, Registry: &install.FakeRegistry{}},
		Listen:  func() (net.Listener, error) { return ipc.Listen(sock) },
	}
}

const id = "abcdefghijklmnopabcdefghijklmnop"

func TestTray(t *testing.T) {
	t.Run("DSK-02: a taken hotkey: keep running without it and say so in the menu and in hello", func(t *testing.T) {
		p := newFake()
		p.Take(hotkey.Default("windows"))
		a := newApp(t, p)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		if p.Current("windows") != "" {
			t.Fatal("registered anyway")
		}
		if !strings.Contains(a.HotkeyLine(), "Ctrl+Alt+Space is taken") {
			t.Fatal(a.HotkeyLine())
		}
		if a.info().HotkeyState != "taken" {
			t.Fatalf("%+v", a.info())
		}
		labels := []string{}
		for _, item := range a.Menu() {
			labels = append(labels, item.Label)
		}
		if !strings.Contains(strings.Join(labels, "|"), "Change hotkey…") {
			t.Fatal(labels)
		}
	})

	t.Run("DSK-02: changing to a taken hotkey keeps the old one", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		p.Take(hotkey.Hotkey{Mods: hotkey.Ctrl | hotkey.Alt, Key: "R"})
		p.UI.Instruction = "Ctrl+Alt+R"
		a.ChangeHotkey(context.Background())
		if p.Current("windows") != "Ctrl+Alt+Space" || !strings.Contains(p.UI.Dialogs[0].Text, "Ctrl+Alt+R is taken") {
			t.Fatalf("%q %v", p.Current("windows"), p.UI.Dialogs)
		}
	})

	t.Run("DSK-03: an invalid hotkey is refused with the reason; the old one stays", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		p.UI.Instruction = "Ctrl+Esc"
		a.ChangeHotkey(context.Background())
		if p.Current("windows") != "Ctrl+Alt+Space" || !strings.Contains(p.UI.Dialogs[0].Text, "Esc cancels") {
			t.Fatalf("%q %v", p.Current("windows"), p.UI.Dialogs)
		}
		cfg, _ := config.Load()
		if cfg.Hotkey != "" {
			t.Fatalf("saved %q", cfg.Hotkey)
		}
	})

	t.Run("DSK-03: a saved hotkey that isn't valid falls back to the default", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		if err := config.Save(config.Config{Hotkey: "Win+N"}); err != nil {
			t.Fatal(err)
		}
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		if p.Current("windows") != "Ctrl+Alt+Space" || a.info().HotkeyState != "invalid" {
			t.Fatalf("%q %+v", p.Current("windows"), a.info())
		}
	})

	t.Run("a new hotkey is registered, saved and sent to the browsers", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		p.UI.Instruction = "ctrl+shift+f9"
		a.ChangeHotkey(context.Background())
		cfg, _ := config.Load()
		if p.Current("windows") != "Ctrl+Shift+F9" || cfg.Hotkey != "Ctrl+Shift+F9" || a.info().Hotkey != "Ctrl+Shift+F9" {
			t.Fatalf("%q %q %+v", p.Current("windows"), cfg.Hotkey, a.info())
		}
	})

	t.Run("DSK-46: Set up from a temporary place says where to put the helper; nothing is written or saved", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		a.Install.TempDir = filepath.Dir(a.Install.Exe)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		p.UI.Instruction = id
		a.SetUp(context.Background())
		if len(p.UI.Dialogs) != 1 || !strings.Contains(p.UI.Dialogs[0].Text, `Set up didn't finish: Nib Helper runs from a temporary folder`) ||
			!strings.Contains(p.UI.Dialogs[0].Text, `%LOCALAPPDATA%\Programs\Nib`) {
			t.Fatalf("%v", p.UI.Dialogs)
		}
		if len(a.Install.Registry.(*install.FakeRegistry).Values) != 0 {
			t.Fatal("registered anyway")
		}
		if cfg, _ := config.Load(); len(cfg.ExtensionIDs) != 0 {
			t.Fatalf("%+v", cfg)
		}
	})

	t.Run("DSK-43: Set up from the menu writes the registrations and keeps the ID; Remove takes them away and quits", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		p.UI.Instruction = " " + strings.ToUpper(id) + " "
		a.SetUp(context.Background())
		if !strings.Contains(p.UI.Dialogs[0].Text, "Google Chrome, Microsoft Edge, Chromium, Firefox") {
			t.Fatalf("%v", p.UI.Dialogs)
		}
		cfg, _ := config.Load()
		if len(cfg.ExtensionIDs) != 1 || cfg.ExtensionIDs[0] != id {
			t.Fatalf("%+v", cfg)
		}
		report, _ := install.Status(a.Install)
		if report.SetUpAgain || len(report.IDs) != 1 {
			t.Fatalf("%+v", report)
		}

		p.UI.Instruction = "not an id"
		a.SetUp(context.Background())
		if !strings.Contains(p.UI.Dialogs[1].Text, "isn't a Nib ID") {
			t.Fatalf("%v", p.UI.Dialogs)
		}

		p.UI.Choices = []int{0}
		a.Remove(context.Background())
		if len(a.Install.Registry.(*install.FakeRegistry).Values) != 0 || p.Quits() != 1 {
			t.Fatalf("registry %v quits %d", a.Install.Registry.(*install.FakeRegistry).Values, p.Quits())
		}
		if _, err := os.Stat(filepath.Join(a.Install.Dir, config.FileName)); !errors.Is(err, os.ErrNotExist) {
			t.Fatal("settings left")
		}
	})

	t.Run("DSK-35: a second tray says the first is running and quits", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		second := newFake()
		b := &App{P: second, GOOS: "windows", Listen: a.Listen, Install: a.Install}
		if err := b.Run(); !errors.Is(err, ipc.ErrAlreadyRunning) {
			t.Fatalf("err %v", err)
		}
		if second.Quits() != 1 || !strings.Contains(second.UI.Dialogs[0].Text, "already running") {
			t.Fatalf("%v", second.UI.Dialogs)
		}
	})

	t.Run("DSK-25: Open Nib settings with no browser says how to connect", func(t *testing.T) {
		p := newFake()
		a := newApp(t, p)
		if err := a.Start(); err != nil {
			t.Fatal(err)
		}
		defer a.Stop()
		a.OpenSettings()
		if p.UI.LastNotice() == "" || !strings.Contains(a.Status(), "Waiting for Nib") {
			t.Fatal(p.UI.Notices)
		}
	})
}
