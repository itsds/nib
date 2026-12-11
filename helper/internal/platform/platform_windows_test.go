//go:build windows

package platform

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/itsds/nib/helper/internal/hotkey"
)

// These run on the Windows runner, with the real clipboard and hotkeys.

func startPlatform(t *testing.T) *winPlatform {
	t.Helper()
	p, _ := New()
	w := p.(*winPlatform)
	started := make(chan struct{})
	go func() { _ = w.Run(func() []MenuItem { return nil }, func() { close(started) }) }()
	select {
	case <-started:
	case <-time.After(10 * time.Second):
		t.Fatal("the window thread didn't start")
	}
	t.Cleanup(func() {
		w.Quit()
		for i := 0; i < 100 && w.isRunning(); i++ {
			time.Sleep(20 * time.Millisecond)
		}
	})
	return w
}

func (p *winPlatform) isRunning() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.running
}

func retry[T any](t *testing.T, f func() (T, error)) T {
	t.Helper()
	for i := 0; ; i++ {
		v, err := f()
		if err == nil {
			return v
		}
		if i == 50 {
			t.Fatal(err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func (p *winPlatform) available(name string) bool {
	format := call(procRegisterClipboardFormatW, ptr(utf16Ptr(name)))
	return call(procIsClipboardFormatAvailable, format) != 0
}

// TestMain lets the test program be "another app" that reads the clipboard.
func TestMain(m *testing.M) {
	if os.Getenv("NIB_CLIPBOARD_READER") == "1" {
		runtime.LockOSThread()
		for i := 0; i < 50; i++ {
			if call(procOpenClipboard, 0) != 0 {
				text := ""
				if h := call(procGetClipboardData, cfUnicodeText); h != 0 {
					data := globalBytes(h)
					units := make([]uint16, len(data)/2)
					for j := range units {
						units[j] = uint16(data[2*j]) | uint16(data[2*j+1])<<8
					}
					text = strings.TrimRight(string(utf16Decode(units)), "\x00")
				}
				call(procCloseClipboard)
				fmt.Print(text)
				os.Exit(0)
			}
			time.Sleep(20 * time.Millisecond)
		}
		os.Exit(1)
	}
	os.Exit(m.Run())
}

func utf16Decode(units []uint16) []rune {
	out := []rune{}
	for _, u := range units {
		if u == 0 {
			break
		}
		out = append(out, rune(u))
	}
	return out
}

func TestWindowsClipboard(t *testing.T) {
	p := startPlatform(t)

	t.Run("DSK-08: what you had comes back; DSK-11: the helper's writes are marked for history", func(t *testing.T) {
		retry(t, func() (struct{}, error) { return struct{}{}, p.Put("what you copied\nline two") })
		saved := retry(t, p.Save)
		before := p.Seq()
		retry(t, func() (struct{}, error) { return struct{}{}, p.Put("something else") })
		if p.Seq() == before {
			t.Fatal("the sequence number didn't change")
		}
		retry(t, func() (struct{}, error) { return struct{}{}, p.Restore(saved) })
		text := retry(t, p.Text)
		if text != "what you copied\r\nline two" {
			t.Fatalf("text %q", text)
		}
		for _, name := range []string{"ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"} {
			if !p.available(name) {
				t.Fatalf("%s is missing", name)
			}
		}
	})

	t.Run("DSK-13: another program reading the offer after the paste keys is the paste", func(t *testing.T) {
		read := retry(t, func() (<-chan struct{}, error) { return p.Offer("the rewrite") })
		select {
		case <-read:
			t.Fatal("read before anyone asked")
		case <-time.After(100 * time.Millisecond):
		}
		p.arm() // as SendPaste does
		cmd := exec.Command(os.Args[0], "-test.run=^$")
		cmd.Env = append(os.Environ(), "NIB_CLIPBOARD_READER=1")
		out, err := cmd.Output()
		if err != nil || string(out) != "the rewrite" {
			t.Fatalf("the reader got %q, %v", out, err)
		}
		select {
		case <-read:
		case <-time.After(5 * time.Second):
			t.Fatal("the read wasn't seen")
		}
	})
}

func readInChild(t *testing.T) string {
	t.Helper()
	cmd := exec.Command(os.Args[0], "-test.run=^$")
	cmd.Env = append(os.Environ(), "NIB_CLIPBOARD_READER=1")
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("the reader failed: %v", err)
	}
	return string(out)
}

func TestWindowsEarlyRead(t *testing.T) {
	p := startPlatform(t)
	t.Run("DSK-13: a clipboard manager's read before the paste keys isn't the paste", func(t *testing.T) {
		read := retry(t, func() (<-chan struct{}, error) { return p.Offer("early") })
		if got := readInChild(t); got != "early" {
			t.Fatalf("read %q", got)
		}
		select {
		case <-read:
			t.Fatal("counted as the paste")
		case <-time.After(200 * time.Millisecond):
		}
	})
}

func TestWindowsHotkey(t *testing.T) {
	p := startPlatform(t)
	t.Run("DSK-02: a hotkey another program holds is reported as taken, not stolen", func(t *testing.T) {
		key := hotkey.Hotkey{Mods: hotkey.Ctrl | hotkey.Alt | hotkey.Shift, Key: "F24"}
		mods, vk := key.Windows()
		held := make(chan error, 1)
		release := make(chan struct{})
		go func() {
			runtime.LockOSThread()
			defer runtime.UnlockOSThread()
			r, _, err := procRegisterHotKey.Call(0, 77, uintptr(mods), uintptr(vk))
			if r == 0 {
				held <- err
				return
			}
			held <- nil
			<-release
			call(procUnregisterHotKey, 0, 77)
		}()
		if err := <-held; err != nil {
			t.Fatalf("couldn't hold it: %v", err)
		}
		if err := p.RegisterHotkey(key, func() {}); !errors.Is(err, ErrHotkeyTaken) {
			t.Fatalf("err %v", err)
		}
		close(release)
		time.Sleep(50 * time.Millisecond)
		if err := p.RegisterHotkey(key, func() {}); err != nil {
			t.Fatalf("free now, but %v", err)
		}
		p.UnregisterHotkey()
	})
}
