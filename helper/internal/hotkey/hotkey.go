// Package hotkey reads and checks the helper's hotkey ("Ctrl+Alt+Space") and
// gives the codes Windows (RegisterHotKey: MOD_* and virtual-key codes) and
// macOS (RegisterEventHotKey: Carbon modifiers and kVK_* codes from Events.h)
// need. A hotkey that can't work is refused with a reason (DSK-03).
package hotkey

import (
	"errors"
	"fmt"
	"strings"
)

// Mods are the modifier keys. Super is the Windows key on Windows and
// Command on macOS.
type Mods uint8

const (
	Ctrl Mods = 1 << iota
	Alt
	Shift
	Super
)

// Hotkey is a key and its modifiers.
type Hotkey struct {
	Mods Mods
	// Key is the key's name as String writes it: "Space", "A", "F5", "PageUp".
	Key string
}

// Default is the hotkey on each system: neither is a system shortcut, and
// both leave Nib's own browser hotkey (Ctrl+Shift+Space, Cmd+Shift+Space on
// a Mac) alone.
func Default(goos string) Hotkey {
	if goos == "darwin" {
		return Hotkey{Mods: Ctrl | Shift, Key: "Space"}
	}
	return Hotkey{Mods: Ctrl | Alt, Key: "Space"}
}

// Windows' virtual-key codes (winuser.h).
var winKeys = map[string]uint32{
	"Space": 0x20, "Enter": 0x0D, "Tab": 0x09, "Backspace": 0x08, "Insert": 0x2D, "Delete": 0x2E,
	"Home": 0x24, "End": 0x23, "PageUp": 0x21, "PageDown": 0x22,
	"Left": 0x25, "Up": 0x26, "Right": 0x27, "Down": 0x28, "Esc": 0x1B,
}

// macOS's kVK_* codes (HIToolbox Events.h).
var macKeys = map[string]uint32{
	"A": 0x00, "S": 0x01, "D": 0x02, "F": 0x03, "H": 0x04, "G": 0x05, "Z": 0x06, "X": 0x07, "C": 0x08, "V": 0x09,
	"B": 0x0B, "Q": 0x0C, "W": 0x0D, "E": 0x0E, "R": 0x0F, "Y": 0x10, "T": 0x11, "1": 0x12, "2": 0x13, "3": 0x14,
	"4": 0x15, "6": 0x16, "5": 0x17, "9": 0x19, "7": 0x1A, "8": 0x1C, "0": 0x1D, "O": 0x1F, "U": 0x20, "I": 0x22,
	"P": 0x23, "L": 0x25, "J": 0x26, "K": 0x28, "N": 0x2D, "M": 0x2E,
	"Enter": 0x24, "Tab": 0x30, "Space": 0x31, "Backspace": 0x33, "Esc": 0x35, "Delete": 0x75,
	"Home": 0x73, "End": 0x77, "PageUp": 0x74, "PageDown": 0x79,
	"Left": 0x7B, "Right": 0x7C, "Down": 0x7D, "Up": 0x7E,
	"F1": 0x7A, "F2": 0x78, "F3": 0x63, "F4": 0x76, "F5": 0x60, "F6": 0x61, "F7": 0x62, "F8": 0x64,
	"F9": 0x65, "F10": 0x6D, "F11": 0x67, "F12": 0x6F, "F13": 0x69, "F14": 0x6B, "F15": 0x71, "F16": 0x6A,
	"F17": 0x40, "F18": 0x4F, "F19": 0x50, "F20": 0x5A,
}

func init() {
	for c := 'A'; c <= 'Z'; c++ {
		winKeys[string(c)] = uint32(c)
	}
	for c := '0'; c <= '9'; c++ {
		winKeys[string(c)] = uint32(c)
	}
	for n := 1; n <= 24; n++ {
		winKeys[fmt.Sprintf("F%d", n)] = 0x70 + uint32(n-1)
	}
}

var keyAliases = map[string]string{
	"SPACE": "Space", "SPACEBAR": "Space", "ENTER": "Enter", "RETURN": "Enter", "TAB": "Tab",
	"BACKSPACE": "Backspace", "INSERT": "Insert", "INS": "Insert", "DELETE": "Delete", "DEL": "Delete",
	"HOME": "Home", "END": "End", "PAGEUP": "PageUp", "PGUP": "PageUp", "PAGEDOWN": "PageDown", "PGDN": "PageDown",
	"LEFT": "Left", "UP": "Up", "RIGHT": "Right", "DOWN": "Down", "ESC": "Esc", "ESCAPE": "Esc",
}

var modAliases = map[string]Mods{
	"CTRL": Ctrl, "CONTROL": Ctrl, "ALT": Alt, "OPTION": Alt, "OPT": Alt, "SHIFT": Shift,
	"WIN": Super, "WINDOWS": Super, "SUPER": Super, "META": Super, "CMD": Super, "COMMAND": Super,
}

// ErrInvalid wraps every reason a hotkey is refused.
var ErrInvalid = errors.New("hotkey")

func refuse(reason string) error { return fmt.Errorf("%w: %s", ErrInvalid, reason) }

func keyName(word string) (string, bool) {
	upper := strings.ToUpper(word)
	if name, ok := keyAliases[upper]; ok {
		return name, true
	}
	if len(upper) == 1 && ((upper[0] >= 'A' && upper[0] <= 'Z') || (upper[0] >= '0' && upper[0] <= '9')) {
		return upper, true
	}
	if len(upper) >= 2 && upper[0] == 'F' {
		var n int
		if _, err := fmt.Sscanf(upper[1:], "%d", &n); err == nil && n >= 1 && n <= 24 && fmt.Sprint(n) == upper[1:] {
			return fmt.Sprintf("F%d", n), true
		}
	}
	return "", false
}

// Parse reads a hotkey for a system ("windows" or "darwin") and checks it
// can work there (DSK-03).
func Parse(text, goos string) (Hotkey, error) {
	words := strings.Split(text, "+")
	var h Hotkey
	for _, raw := range words {
		word := strings.TrimSpace(raw)
		if word == "" {
			return Hotkey{}, refuse("write it like Ctrl+Alt+Space")
		}
		if mod, ok := modAliases[strings.ToUpper(word)]; ok {
			if goos == "darwin" && mod == Super && strings.EqualFold(word, "win") {
				return Hotkey{}, refuse("a Mac has no Windows key: use Cmd")
			}
			if goos != "darwin" && mod == Super && (strings.EqualFold(word, "cmd") || strings.EqualFold(word, "command")) {
				return Hotkey{}, refuse("Windows has no Cmd key")
			}
			h.Mods |= mod
			continue
		}
		name, ok := keyName(word)
		if !ok {
			return Hotkey{}, refuse(fmt.Sprintf("%q isn't a key the helper knows", word))
		}
		if h.Key != "" {
			return Hotkey{}, refuse("use one key with Ctrl, Alt, Shift or Cmd")
		}
		h.Key = name
	}
	if h.Key == "" {
		return Hotkey{}, refuse("add a key, like Space")
	}
	return h, Check(h, goos)
}

func isHighF(key string) bool {
	var n int
	_, err := fmt.Sscanf(key, "F%d", &n)
	return err == nil && n >= 13
}

// Check says whether a hotkey can work on a system (DSK-03).
func Check(h Hotkey, goos string) error {
	keys := winKeys
	if goos == "darwin" {
		keys = macKeys
	}
	if _, ok := keys[h.Key]; !ok {
		return refuse(h.Key + " isn't on this keyboard")
	}
	if h.Key == "Esc" {
		return refuse("Esc cancels a rewrite")
	}
	if h.Mods&(Ctrl|Alt|Super) == 0 && !isHighF(h.Key) {
		return refuse("add Ctrl, Alt or Cmd: without one, the key would type")
	}
	if goos != "darwin" {
		if h.Mods&Super != 0 {
			return refuse("Windows keeps the shortcuts with the Windows key")
		}
		if h.Key == "F12" {
			return refuse("Windows keeps F12 for debuggers")
		}
	}
	copyPaste := Ctrl
	if goos == "darwin" {
		copyPaste = Super
	}
	if h.Mods == copyPaste && (h.Key == "C" || h.Key == "V") {
		return refuse("the helper copies and pastes with that key")
	}
	return nil
}

// String writes the hotkey as Parse reads it, in the system's words.
func (h Hotkey) String(goos string) string {
	var parts []string
	if h.Mods&Ctrl != 0 {
		parts = append(parts, "Ctrl")
	}
	if h.Mods&Alt != 0 {
		if goos == "darwin" {
			parts = append(parts, "Option")
		} else {
			parts = append(parts, "Alt")
		}
	}
	if h.Mods&Shift != 0 {
		parts = append(parts, "Shift")
	}
	if h.Mods&Super != 0 {
		if goos == "darwin" {
			parts = append(parts, "Cmd")
		} else {
			parts = append(parts, "Win")
		}
	}
	return strings.Join(append(parts, h.Key), "+")
}

// Windows modifiers for RegisterHotKey (MOD_NOREPEAT: one press, one hotkey).
const (
	modAlt      = 0x0001
	modControl  = 0x0002
	modShift    = 0x0004
	modWin      = 0x0008
	modNoRepeat = 0x4000
)

// Windows returns RegisterHotKey's fsModifiers and vk.
func (h Hotkey) Windows() (mods uint32, vk uint32) {
	mods = modNoRepeat
	if h.Mods&Ctrl != 0 {
		mods |= modControl
	}
	if h.Mods&Alt != 0 {
		mods |= modAlt
	}
	if h.Mods&Shift != 0 {
		mods |= modShift
	}
	if h.Mods&Super != 0 {
		mods |= modWin
	}
	return mods, winKeys[h.Key]
}

// Carbon's modifier bits (Events.h): cmdKey, shiftKey, optionKey, controlKey.
const (
	cmdKey     = 1 << 8
	shiftKey   = 1 << 9
	optionKey  = 1 << 11
	controlKey = 1 << 12
)

// Mac returns RegisterEventHotKey's key code and modifiers.
func (h Hotkey) Mac() (keyCode uint32, mods uint32) {
	if h.Mods&Ctrl != 0 {
		mods |= controlKey
	}
	if h.Mods&Alt != 0 {
		mods |= optionKey
	}
	if h.Mods&Shift != 0 {
		mods |= shiftKey
	}
	if h.Mods&Super != 0 {
		mods |= cmdKey
	}
	return macKeys[h.Key], mods
}

// KeyCode is a key's code on a system, for keys the helper itself presses.
func KeyCode(key, goos string) (uint32, bool) {
	if goos == "darwin" {
		code, ok := macKeys[key]
		return code, ok
	}
	code, ok := winKeys[key]
	return code, ok
}
