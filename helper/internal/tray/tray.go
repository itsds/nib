// Package tray is the helper's running side: the socket the bridges connect
// to, the hub, the hotkey and the flow it starts, and the tray menu (status,
// Change hotkey…, Set up for browsers…, Open Nib settings, Remove…, Quit).
package tray

import (
	"context"
	"errors"
	"net"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/itsds/nib/helper/internal/config"
	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/hotkey"
	"github.com/itsds/nib/helper/internal/hub"
	"github.com/itsds/nib/helper/internal/install"
	"github.com/itsds/nib/helper/internal/ipc"
	"github.com/itsds/nib/helper/internal/platform"
)

// MaxIDs is how many Nib IDs Set up keeps allowed (the newest first).
const MaxIDs = 4

// App is the running tray.
type App struct {
	P    platform.Platform
	GOOS string
	// Install says where Set up writes; Exe, Home, Dir and Registry are
	// filled in by main.
	Install install.Options
	// Listen opens the socket (ipc.Listen on the real path).
	Listen func() (net.Listener, error)
	// Timing is the flow's timing (flow.DefaultTiming).
	Timing flow.Timing
	// Done, if set, hears how each run of the flow ended (the desktop E2E).
	Done func(flow.Outcome)

	mu       sync.Mutex
	cfg      config.Config
	key      hotkey.Hotkey
	keyState string
	access   bool
	hub      *hub.Hub
	runner   *flow.Runner
	listener net.Listener
	quit     chan struct{}
}

func (a *App) osName() string {
	switch a.GOOS {
	case "darwin":
		return "macos"
	case "windows":
		return "windows"
	}
	return "linux"
}

func (a *App) info() hub.Info {
	a.mu.Lock()
	defer a.mu.Unlock()
	access := "not-needed"
	if a.GOOS == "darwin" {
		access = "missing"
		if a.access {
			access = "ok"
		}
	}
	return hub.Info{OS: a.osName(), Hotkey: a.key.String(a.GOOS), HotkeyState: a.keyState, Accessibility: access}
}

// Hub is the tray's hub, once Start ran.
func (a *App) Hub() *hub.Hub { return a.hub }

// Runner starts the flows, once Start ran.
func (a *App) Runner() *flow.Runner { return a.runner }

// Start opens the socket, loads the settings and registers the hotkey. A
// second tray finds the first one answering and stops (DSK-35).
func (a *App) Start() error {
	listener, err := a.Listen()
	if err != nil {
		return err
	}
	cfg, err := config.Load()
	if err != nil {
		cfg = config.Config{}
	}
	a.mu.Lock()
	a.listener = listener
	a.cfg = cfg
	a.access = a.P.Accessibility()
	a.quit = make(chan struct{})
	a.mu.Unlock()

	a.hub = hub.New(hub.Info{OS: a.osName()}, nil)
	a.runner = &flow.Runner{New: a.newFlow, Done: a.Done}
	a.registerSaved()
	a.hub.SetInfo(a.info())
	go func() { _ = a.hub.Serve(listener) }()
	if a.GOOS == "darwin" {
		go a.watchAccessibility()
	}
	return nil
}

// Stop closes the socket and lets the hotkey go.
func (a *App) Stop() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.listener != nil {
		_ = a.listener.Close()
		a.listener = nil
	}
	if a.quit != nil {
		close(a.quit)
		a.quit = nil
	}
	a.P.UnregisterHotkey()
}

func (a *App) newFlow() *flow.Flow {
	return &flow.Flow{System: a.P, Clipboard: a.P, UI: a.P, Bridge: a.hub, Timing: a.Timing, Mac: a.GOOS == "darwin"}
}

func (a *App) onHotkey() { a.runner.Hotkey() }

// registerSaved registers the saved hotkey, or the default when there is
// none or it isn't valid; a taken one is noted, not forced (DSK-02).
func (a *App) registerSaved() {
	a.mu.Lock()
	saved := a.cfg.Hotkey
	a.mu.Unlock()
	key, state := hotkey.Default(a.GOOS), "ok"
	if saved != "" {
		if parsed, err := hotkey.Parse(saved, a.GOOS); err == nil {
			key = parsed
		} else {
			state = "invalid"
		}
	}
	if err := a.P.RegisterHotkey(key, a.onHotkey); err != nil {
		state = "taken"
	}
	a.mu.Lock()
	a.key, a.keyState = key, state
	a.mu.Unlock()
}

// watchAccessibility notices when you allow Accessibility (macOS), so
// Options and the menu say so.
func (a *App) watchAccessibility() {
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	for {
		a.mu.Lock()
		quit := a.quit
		a.mu.Unlock()
		if quit == nil {
			return
		}
		select {
		case <-quit:
			return
		case <-ticker.C:
			now := a.P.Accessibility()
			a.mu.Lock()
			changed := now != a.access
			a.access = now
			a.mu.Unlock()
			if changed {
				a.hub.SetInfo(a.info())
			}
		}
	}
}

func browserName(id string) string {
	if id == "firefox" {
		return "Firefox"
	}
	return "Chrome"
}

// Status is the menu's first line.
func (a *App) Status() string {
	status := a.hub.Status()
	switch status.State {
	case hub.Ready:
		return "Connected to Nib in " + browserName(status.Browser)
	case hub.UpdateHelper:
		return "Nib is newer: download Nib Helper again"
	case hub.UpdateNib:
		return "Nib Helper is newer: update Nib"
	}
	return "Waiting for Nib in Chrome or Firefox"
}

// HotkeyLine is the menu's hotkey line (DSK-02).
func (a *App) HotkeyLine() string {
	info := a.info()
	switch info.HotkeyState {
	case "taken":
		return info.Hotkey + " is taken by another app: change it"
	case "invalid":
		return "Your saved hotkey isn't valid: " + info.Hotkey + " instead"
	}
	return "Hotkey: " + info.Hotkey
}

// Menu is the tray menu, built each time it opens.
func (a *App) Menu() []platform.MenuItem {
	items := []platform.MenuItem{
		{Label: a.Status(), Disabled: true},
		{Label: a.HotkeyLine(), Disabled: true},
	}
	if info := a.info(); info.Accessibility == "missing" {
		items = append(items, platform.MenuItem{Label: "Allow Accessibility…", Action: a.P.OpenAccessibilitySettings})
	}
	ready := a.hub.Status().State == hub.Ready
	return append(items,
		platform.MenuItem{Separator: true},
		platform.MenuItem{Label: "Change hotkey…", Action: func() { a.ChangeHotkey(context.Background()) }},
		platform.MenuItem{Label: "Set up for browsers…", Action: func() { a.SetUp(context.Background()) }},
		platform.MenuItem{Label: "Open Nib settings", Disabled: !ready, Action: a.OpenSettings},
		platform.MenuItem{Separator: true},
		platform.MenuItem{Label: "Remove from this computer…", Action: func() { a.Remove(context.Background()) }},
		platform.MenuItem{Label: "Quit Nib Helper", Action: a.P.Quit},
	)
}

var ok = []string{"OK"}

// ChangeHotkey asks for a new hotkey; an invalid or taken one is refused and
// the old one kept (DSK-02, DSK-03).
func (a *App) ChangeHotkey(ctx context.Context) {
	a.mu.Lock()
	old, oldState := a.key, a.keyState
	a.mu.Unlock()
	example := hotkey.Default(a.GOOS).String(a.GOOS)
	text, done := a.P.Ask(ctx, "Change hotkey", "Type the hotkey, like "+example+":", old.String(a.GOOS))
	if !done || strings.TrimSpace(text) == "" {
		return
	}
	key, err := hotkey.Parse(text, a.GOOS)
	if err != nil {
		reason := strings.TrimPrefix(err.Error(), hotkey.ErrInvalid.Error()+": ")
		a.P.Choose(ctx, "Change hotkey", "That hotkey can't work: "+reason+". You still have "+old.String(a.GOOS)+".", ok)
		return
	}
	if key == old && oldState == "ok" {
		return
	}
	a.P.UnregisterHotkey()
	if err := a.P.RegisterHotkey(key, a.onHotkey); err != nil {
		state := oldState
		if a.P.RegisterHotkey(old, a.onHotkey) != nil {
			state = "taken"
		}
		a.mu.Lock()
		a.keyState = state
		a.mu.Unlock()
		a.P.Choose(ctx, "Change hotkey", key.String(a.GOOS)+" is taken by another app or by the system. You still have "+old.String(a.GOOS)+".", ok)
		a.hub.SetInfo(a.info())
		return
	}
	a.mu.Lock()
	a.key, a.keyState = key, "ok"
	a.cfg.Hotkey = key.String(a.GOOS)
	cfg := a.cfg
	a.mu.Unlock()
	_ = config.Save(cfg)
	a.hub.SetInfo(a.info())
	a.P.Notify("Nib Helper", "The hotkey is now "+key.String(a.GOOS)+".")
}

// SetUp registers the helper with the browsers for a Nib ID (DSK-43, DSK-45).
func (a *App) SetUp(ctx context.Context) {
	a.mu.Lock()
	saved := slices.Clone(a.cfg.ExtensionIDs)
	a.mu.Unlock()
	initial := ""
	if len(saved) > 0 {
		initial = saved[0]
	}
	text, done := a.P.Ask(ctx, "Set up for browsers",
		"Your Nib ID, from Nib's Options → Desktop helper (for Firefox alone, leave it empty):", initial)
	if !done {
		return
	}
	id := strings.ToLower(strings.TrimSpace(text))
	ids := []string{}
	if id != "" {
		if !config.ValidExtensionID(id) {
			a.P.Choose(ctx, "Set up for browsers", "That isn't a Nib ID: it is 32 letters from a to p. Copy it from Nib's Options → Desktop helper.", ok)
			return
		}
		ids = append(ids, id)
	}
	for _, old := range saved {
		if len(ids) < MaxIDs && !slices.Contains(ids, old) {
			ids = append(ids, old)
		}
	}
	browsers, err := install.Install(a.Install, ids)
	if err != nil {
		reason := strings.TrimPrefix(err.Error(), "install: ")
		if why := install.Temporary(a.Install); errors.Is(err, install.ErrTemporary) && why != "" {
			reason = why
		}
		a.P.Choose(ctx, "Set up for browsers", "Set up didn't finish: "+reason, ok)
		return
	}
	a.mu.Lock()
	a.cfg.ExtensionIDs = ids
	cfg := a.cfg
	a.mu.Unlock()
	if err := config.Save(cfg); err != nil {
		a.P.Choose(ctx, "Set up for browsers", "Set up couldn't save its settings: "+err.Error(), ok)
		return
	}
	a.P.Choose(ctx, "Set up for browsers",
		"Nib Helper is set up for "+strings.Join(browsers, ", ")+
			", and starts when you log in. Now turn on Use Nib Helper in Nib's Options → Desktop helper (or click Check again there).", ok)
}

// OpenSettings opens Nib's Options at Desktop helper.
func (a *App) OpenSettings() {
	if err := a.hub.OpenOptions("desktop"); errors.Is(err, hub.ErrNoBrowser) {
		a.P.Notify("Nib Helper", flow.MsgNoBrowser)
	}
}

// Remove takes the helper's registrations away and quits (DSK-43).
func (a *App) Remove(ctx context.Context) {
	if a.P.Choose(ctx, "Remove Nib Helper",
		"This removes Nib Helper's browser registrations, its login item and its settings, then quits. The program itself stays where it is: delete it afterwards.",
		[]string{"Remove", "Cancel"}) != 0 {
		return
	}
	if err := install.Uninstall(a.Install); err != nil {
		a.P.Choose(ctx, "Remove Nib Helper", "Some of it couldn't be removed: "+err.Error(), ok)
		return
	}
	a.P.Quit()
}

// Run is the tray: it starts once the system's loop runs. A second tray says
// the first is running and quits (DSK-35).
func (a *App) Run() error {
	var startErr error
	err := a.P.Run(a.Menu, func() {
		if err := a.Start(); err != nil {
			startErr = err
			text := "Nib Helper couldn't start: " + err.Error()
			if errors.Is(err, ipc.ErrAlreadyRunning) {
				text = "Nib Helper is already running: its icon is in the " + map[bool]string{true: "menu bar", false: "notification area"}[a.GOOS == "darwin"] + "."
			}
			a.P.Choose(context.Background(), "Nib Helper", text, ok)
			a.P.Quit()
		}
	})
	a.Stop()
	if startErr != nil {
		return startErr
	}
	return err
}
