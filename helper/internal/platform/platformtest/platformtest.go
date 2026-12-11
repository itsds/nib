// Package platformtest is a fake platform: the flowtest desktop and UI, a
// hotkey table and a tray loop. The tray's tests use it, and so does the
// scripted tray of the desktop E2E (cmd/nib-fake-tray).
package platformtest

import (
	"sync"

	"github.com/itsds/nib/helper/internal/flow/flowtest"
	"github.com/itsds/nib/helper/internal/hotkey"
	"github.com/itsds/nib/helper/internal/platform"
)

// Fake is the fake desktop, with a hotkey table and a tray loop.
type Fake struct {
	*flowtest.Desktop
	*flowtest.UI

	mu         sync.Mutex
	taken      map[hotkey.Hotkey]bool
	registered *hotkey.Hotkey
	onPress    func()
	quit       chan struct{}
	quits      int
}

var _ platform.Platform = (*Fake)(nil)

// New is a fake desktop with nothing selected yet.
func New() *Fake {
	return &Fake{Desktop: flowtest.NewDesktop(""), UI: &flowtest.UI{}, taken: map[hotkey.Hotkey]bool{}, quit: make(chan struct{})}
}

// Take makes a hotkey taken by another app (DSK-02).
func (f *Fake) Take(h hotkey.Hotkey) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.taken[h] = true
}

func (f *Fake) RegisterHotkey(h hotkey.Hotkey, onPress func()) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.taken[h] {
		return platform.ErrHotkeyTaken
	}
	f.registered = &h
	f.onPress = onPress
	return nil
}

func (f *Fake) UnregisterHotkey() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.registered = nil
	f.onPress = nil
}

// Press presses the registered hotkey. It reports whether one is registered.
func (f *Fake) Press() bool {
	f.mu.Lock()
	onPress := f.onPress
	f.mu.Unlock()
	if onPress == nil {
		return false
	}
	onPress()
	return true
}

// Current is the registered hotkey's name, or "".
func (f *Fake) Current(goos string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.registered == nil {
		return ""
	}
	return f.registered.String(goos)
}

func (f *Fake) Run(menu func() []platform.MenuItem, start func()) error {
	start()
	<-f.quit
	return nil
}

func (f *Fake) Quit() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.quits++
	if f.quits == 1 {
		close(f.quit)
	}
}

// Quits counts Quit calls.
func (f *Fake) Quits() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.quits
}
