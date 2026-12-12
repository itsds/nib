// Package platform is the system's side of the helper: the tray icon and its
// menu, the global hotkey, the keyboard, the clipboard and the helper's
// windows. Windows (platform_windows.go, golang.org/x/sys/windows, no cgo) and
// macOS (platform_darwin.go, cgo and Objective-C) each implement Platform; the
// flow and the tray only see this interface.
package platform

import (
	"errors"

	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/hotkey"
)

// MenuItem is a line in the tray menu.
type MenuItem struct {
	Label     string
	Disabled  bool
	Separator bool
	Action    func()
}

// Platform is everything the helper needs from the system.
type Platform interface {
	flow.System
	flow.Clipboard
	flow.UI
	// RegisterHotkey makes h the global hotkey. ErrHotkeyTaken: another app
	// or the system has it (DSK-02); the helper never takes it from them.
	RegisterHotkey(h hotkey.Hotkey, onPress func()) error
	UnregisterHotkey()
	// Run shows the tray icon and runs the system's event loop on the
	// calling goroutine (the main one) until Quit. menu builds the menu each
	// time it opens; start runs once, when the loop is running.
	Run(menu func() []MenuItem, start func()) error
	Quit()
}

// ErrHotkeyTaken: the hotkey belongs to another app or to the system.
var ErrHotkeyTaken = errors.New("platform: the hotkey is taken")

// ErrUnsupported: this system has no desktop layer (Linux: the bridge and
// the CLI work; the tray doesn't).
var ErrUnsupported = errors.New("platform: Nib Helper's tray runs on Windows and macOS")
