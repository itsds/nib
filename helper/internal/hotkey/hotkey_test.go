package hotkey

import (
	"errors"
	"testing"
)

func TestParse(t *testing.T) {
	t.Run("DSK-03: valid hotkeys, in any case and spacing, written back the system's way", func(t *testing.T) {
		cases := []struct{ in, goos, want string }{
			{"Ctrl+Alt+Space", "windows", "Ctrl+Alt+Space"},
			{" ctrl + alt + space ", "windows", "Ctrl+Alt+Space"},
			{"Control+Shift+Space", "darwin", "Ctrl+Shift+Space"},
			{"Option+Cmd+R", "darwin", "Option+Cmd+R"},
			{"Alt+Cmd+r", "darwin", "Option+Cmd+R"},
			{"Ctrl+Shift+F9", "windows", "Ctrl+Shift+F9"},
			{"F13", "windows", "F13"},
			{"Ctrl+PgDn", "windows", "Ctrl+PageDown"},
			{"Ctrl+Alt+Return", "darwin", "Ctrl+Option+Enter"},
		}
		for _, c := range cases {
			h, err := Parse(c.in, c.goos)
			if err != nil {
				t.Errorf("%q on %s: %v", c.in, c.goos, err)
				continue
			}
			if got := h.String(c.goos); got != c.want {
				t.Errorf("%q: got %q, want %q", c.in, got, c.want)
			}
			again, err := Parse(h.String(c.goos), c.goos)
			if err != nil || again != h {
				t.Errorf("%q does not read back: %v", h.String(c.goos), err)
			}
		}
	})

	t.Run("DSK-03: hotkeys that can't work are refused with a reason", func(t *testing.T) {
		cases := []struct{ in, goos string }{
			{"", "windows"},
			{"Ctrl+Alt", "windows"},         // no key
			{"Space", "windows"},            // would type
			{"Shift+A", "windows"},          // would type
			{"Ctrl+Esc", "windows"},         // Esc cancels
			{"Ctrl+Alt+Space+X", "windows"}, // two keys
			{"Win+N", "windows"},            // Windows' own
			{"Ctrl+F12", "windows"},         // reserved
			{"Ctrl+C", "windows"},           // the helper's copy
			{"Ctrl+V", "windows"},           // the helper's paste
			{"Cmd+V", "darwin"},             // the helper's paste on a Mac
			{"Ctrl+Insert", "darwin"},       // no Insert on a Mac
			{"Ctrl+F21", "darwin"},          // no F21 on a Mac
			{"Cmd+Ctrl+Euro", "darwin"},     // unknown
			{"Win+Space", "darwin"},         // no Windows key
			{"Cmd+Space", "windows"},        // no Cmd key
			{"Ctrl++", "windows"},           // empty part
			{"Ctrl+F0", "windows"},
		}
		for _, c := range cases {
			if _, err := Parse(c.in, c.goos); !errors.Is(err, ErrInvalid) {
				t.Errorf("%q on %s: accepted", c.in, c.goos)
			}
		}
	})

	t.Run("the defaults are valid and not the browser's Nib hotkey", func(t *testing.T) {
		for _, goos := range []string{"windows", "darwin"} {
			h := Default(goos)
			if err := Check(h, goos); err != nil {
				t.Fatalf("%s: %v", goos, err)
			}
		}
		if Default("windows").String("windows") != "Ctrl+Alt+Space" || Default("darwin").String("darwin") != "Ctrl+Shift+Space" {
			t.Fatal("defaults changed: update PLAN and USAGE")
		}
	})

	t.Run("codes for RegisterHotKey and RegisterEventHotKey", func(t *testing.T) {
		mods, vk := Hotkey{Mods: Ctrl | Alt, Key: "Space"}.Windows()
		if mods != 0x4003 || vk != 0x20 {
			t.Fatalf("windows %#x %#x", mods, vk)
		}
		if _, vk := (Hotkey{Mods: Ctrl, Key: "F24"}).Windows(); vk != 0x87 {
			t.Fatalf("F24 %#x", vk)
		}
		code, mmods := Hotkey{Mods: Ctrl | Shift, Key: "Space"}.Mac()
		if code != 0x31 || mmods != (1<<12|1<<9) {
			t.Fatalf("mac %#x %#x", code, mmods)
		}
		if c, _ := KeyCode("C", "darwin"); c != 0x08 {
			t.Fatal("kVK_ANSI_C")
		}
		if v, _ := KeyCode("V", "windows"); v != 'V' {
			t.Fatal("VK V")
		}
	})
}
