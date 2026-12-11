//go:build darwin && cgo

package platform

import (
	"os"
	"os/exec"
	"testing"
	"time"
)

// These run on the macOS runner: AppKit's loop on the main thread, the real
// pasteboard and Carbon hotkeys.
func TestMain(m *testing.M) {
	started := make(chan struct{})
	code := 0
	go func() {
		<-started
		code = m.Run()
		mac.Quit()
	}()
	_ = mac.Run(func() []MenuItem { return nil }, func() { close(started) })
	os.Exit(code)
}

func pbpaste(t *testing.T) string {
	t.Helper()
	out, err := exec.Command("/usr/bin/pbpaste").Output()
	if err != nil {
		t.Fatal(err)
	}
	return string(out)
}

func TestMacClipboard(t *testing.T) {
	t.Run("DSK-08: what you had comes back; DSK-11: the helper's writes are marked transient", func(t *testing.T) {
		_ = mac.Put("what you copied\nline two")
		saved, _ := mac.Save()
		before := mac.Seq()
		_ = mac.Put("something else")
		if mac.Seq() == before {
			t.Fatal("changeCount didn't change")
		}
		_ = mac.Restore(saved)
		if text, _ := mac.Text(); text != "what you copied\nline two" {
			t.Fatalf("text %q", text)
		}
		if !clipboardHas("org.nspasteboard.TransientType") {
			t.Fatal("not marked transient")
		}
	})

	t.Run("DSK-13: a read after the paste keys is the paste; one before isn't", func(t *testing.T) {
		read, _ := mac.Offer("early")
		if got := pbpaste(t); got != "early" {
			t.Fatalf("read %q", got)
		}
		select {
		case <-read:
			t.Fatal("a read before the paste counted")
		case <-time.After(200 * time.Millisecond):
		}

		read, _ = mac.Offer("the rewrite")
		mac.mu.Lock()
		mac.armed = true // as SendPaste does
		mac.mu.Unlock()
		if got := pbpaste(t); got != "the rewrite" {
			t.Fatalf("read %q", got)
		}
		select {
		case <-read:
		case <-time.After(5 * time.Second):
			t.Fatal("the read wasn't seen")
		}
	})
}

func TestMacHotkey(t *testing.T) {
	t.Run("DSK-02: a system shortcut is reported as taken, not taken over", func(t *testing.T) {
		code, mods, ok := firstSystemShortcut()
		if !ok {
			t.Skip("this Mac has no system shortcut turned on")
		}
		if got := registerRaw(3, code, mods); got != 1 {
			t.Fatalf("register %#x %#x: %d", code, mods, got)
		}
	})

	t.Run("DSK-02: a free hotkey registers and lets go", func(t *testing.T) {
		const kVKF19, controlOptionCmd = 0x50, 1<<12 | 1<<11 | 1<<8
		if got := registerRaw(3, kVKF19, controlOptionCmd); got != 0 {
			t.Fatalf("register: %d", got)
		}
		if got := registerRaw(3, kVKF19, controlOptionCmd); got != 0 {
			t.Fatalf("again (the same ID replaces): %d", got)
		}
	})
}
