package hub

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/itsds/nib/helper/internal/nm"
	"github.com/itsds/nib/helper/internal/protocol"
)

var info = Info{OS: "windows", Hotkey: "Ctrl+Alt+Space", HotkeyState: "ok", Accessibility: "not-needed"}

// ext is the extension's side of one bridge.
type ext struct {
	t    *testing.T
	conn net.Conn
}

func connect(t *testing.T, h *Hub) *ext {
	t.Helper()
	server, client := net.Pipe()
	go h.ServeConn(server)
	t.Cleanup(func() { client.Close() })
	return &ext{t: t, conn: client}
}

func (e *ext) send(v any) {
	e.t.Helper()
	data, err := json.Marshal(v)
	if err != nil {
		e.t.Fatal(err)
	}
	if err := nm.Write(e.conn, data, protocol.MaxMessageBytes); err != nil {
		e.t.Fatal(err)
	}
}

func (e *ext) read() map[string]any {
	e.t.Helper()
	e.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	data, err := nm.Read(e.conn, protocol.MaxMessageBytes)
	for err == nil && len(data) == 0 { // the hub's keepalive
		data, err = nm.Read(e.conn, protocol.MaxMessageBytes)
	}
	if err != nil {
		e.t.Fatal(err)
	}
	if _, err := protocol.DecodeFromHelper(data); err != nil {
		e.t.Fatalf("the hub sent an invalid message %s: %v", data, err)
	}
	var m map[string]any
	json.Unmarshal(data, &m)
	return m
}

func welcome(browser string, p int) map[string]any {
	return map[string]any{
		"type": "welcome", "version": "1.4.0", "protocol": p, "browser": browser, "maxChars": 20000,
		"modes": []map[string]string{{"id": "polish", "label": "Polish"}},
	}
}

func (e *ext) welcome(browser string) {
	e.t.Helper()
	e.send(welcome(browser, protocol.Version))
	if m := e.read(); m["type"] != "hello" {
		e.t.Fatalf("want hello, got %v", m)
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !cond() {
		if time.Now().After(deadline) {
			t.Fatal("timed out")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

type outcome struct {
	result Result
	err    error
	events []Event
}

func rewrite(ctx context.Context, h *Hub, req Request) <-chan outcome {
	out := make(chan outcome, 1)
	go func() {
		var events []Event
		r, err := h.Rewrite(ctx, req, func(e Event) { events = append(events, e) })
		out <- outcome{r, err, events}
	}()
	return out
}

func TestHub(t *testing.T) {
	t.Run("DSK-25: no browser connected: NoBrowser, and Rewrite says so", func(t *testing.T) {
		h := New(info, nil)
		if h.Status().State != NoBrowser {
			t.Fatal("want NoBrowser")
		}
		if _, err := h.Rewrite(context.Background(), Request{Mode: "polish", Text: "x"}, nil); !errors.Is(err, ErrNoBrowser) {
			t.Fatalf("got %v", err)
		}
	})

	t.Run("DSK-01: welcome gets hello; a rewrite goes out and its answer comes back", func(t *testing.T) {
		h := New(info, nil)
		e := connect(t, h)
		e.send(welcome("chrome", protocol.Version))
		hello := e.read()
		if hello["type"] != "hello" || hello["hotkey"] != "Ctrl+Alt+Space" || hello["os"] != "windows" {
			t.Fatalf("hello %v", hello)
		}
		waitFor(t, func() bool { return h.Status().State == Ready })
		if s := h.Status(); s.Browser != "chrome" || s.Welcome.MaxChars != 20000 {
			t.Fatalf("status %+v", s)
		}
		done := rewrite(context.Background(), h, Request{Mode: "custom", Text: "Their here.", Instruction: "Shorter", ConfirmOverBudget: true})
		start := e.read()
		if start["type"] != "rewrite.start" || start["text"] != "Their here." || start["mode"] != "custom" ||
			start["instruction"] != "Shorter" || start["confirmOverBudget"] != true {
			t.Fatalf("start %v", start)
		}
		id := start["id"]
		e.send(map[string]any{"type": "rewrite.thinking", "id": id})
		e.send(map[string]any{"type": "rewrite.progress", "id": id, "chars": 7})
		// An answer for another rewrite is not this one's.
		e.send(map[string]any{"type": "rewrite.done", "id": "r-999", "text": "no", "changed": true, "incomplete": false, "warnings": []string{}})
		e.send(map[string]any{"type": "rewrite.done", "id": id, "text": "They're here.", "changed": true, "incomplete": false, "warnings": []string{"w"}})
		got := <-done
		if got.err != nil || got.result.Text != "They're here." || !got.result.Changed || len(got.result.Warnings) != 1 {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("DSK-19, DSK-20: an error comes back in Nib's words, with its section and canOverride", func(t *testing.T) {
		h := New(info, nil)
		e := connect(t, h)
		e.welcome("chrome")
		done := rewrite(context.Background(), h, Request{Mode: "polish", Text: "x"})
		id := e.read()["id"]
		e.send(map[string]any{"type": "rewrite.error", "id": id, "code": "BUDGET_EXCEEDED", "message": "Cap.", "canOverride": true, "section": "budget"})
		got := <-done
		var re *RewriteError
		if !errors.As(got.err, &re) || re.Code != "BUDGET_EXCEEDED" || !re.CanOverride || re.Section != "budget" || re.Message != "Cap." {
			t.Fatalf("got %+v", got)
		}
	})

	t.Run("DSK-04: cancelling sends rewrite.cancel", func(t *testing.T) {
		h := New(info, nil)
		e := connect(t, h)
		e.welcome("chrome")
		ctx, cancel := context.WithCancel(context.Background())
		done := rewrite(ctx, h, Request{Mode: "polish", Text: "x"})
		id := e.read()["id"]
		cancel()
		if m := e.read(); m["type"] != "rewrite.cancel" || m["id"] != id {
			t.Fatalf("want cancel, got %v", m)
		}
		if got := <-done; !errors.Is(got.err, context.Canceled) {
			t.Fatalf("got %v", got.err)
		}
	})

	t.Run("DSK-29: the bridge going during a rewrite ends it as lost", func(t *testing.T) {
		h := New(info, nil)
		e := connect(t, h)
		e.welcome("chrome")
		done := rewrite(context.Background(), h, Request{Mode: "polish", Text: "x"})
		e.read()
		e.conn.Close()
		if got := <-done; !errors.Is(got.err, ErrConnectionLost) {
			t.Fatalf("got %v", got.err)
		}
		waitFor(t, func() bool { return h.Status().State == NoBrowser })
	})

	t.Run("DSK-29: a bridge that goes silent, its close never reported, is dropped and its rewrite ends as lost", func(t *testing.T) {
		h := New(info, nil)
		h.SetKeepalive(100 * time.Millisecond)
		e := connect(t, h)
		e.welcome("chrome")
		done := rewrite(context.Background(), h, Request{Mode: "polish", Text: "x"})
		e.read()
		// The bridge neither reads nor writes from here on.
		select {
		case got := <-done:
			if !errors.Is(got.err, ErrConnectionLost) {
				t.Fatalf("got %v", got.err)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("the silent bridge was kept")
		}
		waitFor(t, func() bool { return h.Status().State == NoBrowser })
	})

	t.Run("keepalives: the hub sends them and skips the bridge's", func(t *testing.T) {
		h := New(info, nil)
		h.SetKeepalive(50 * time.Millisecond)
		e := connect(t, h)
		e.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		if frame, err := nm.Read(e.conn, protocol.MaxMessageBytes); err != nil || len(frame) != 0 {
			t.Fatalf("want an empty keepalive, got %q, %v", frame, err)
		}
		if err := nm.Write(e.conn, nil, protocol.MaxMessageBytes); err != nil {
			t.Fatal(err)
		}
		e.welcome("chrome") // read skips the hub's keepalives
		// Answering keepalives keeps the bridge: it is still there after many.
		stop := make(chan struct{})
		defer close(stop)
		go func() {
			for {
				select {
				case <-stop:
					return
				case <-time.After(20 * time.Millisecond):
					if nm.Write(e.conn, nil, protocol.MaxMessageBytes) != nil {
						return
					}
				}
			}
		}()
		go func() {
			for {
				e.conn.SetReadDeadline(time.Now().Add(time.Second))
				if _, err := nm.Read(e.conn, protocol.MaxMessageBytes); err != nil {
					select {
					case <-stop:
						return
					default:
					}
				}
			}
		}()
		time.Sleep(500 * time.Millisecond)
		if s := h.Status(); s.State != Ready {
			t.Fatalf("a bridge that answers was dropped: %v", s.State)
		}
	})

	t.Run("no answer in time: ErrTimeout, and a cancel goes out", func(t *testing.T) {
		h := New(info, nil)
		h.SetTimeout(50 * time.Millisecond)
		e := connect(t, h)
		e.welcome("chrome")
		done := rewrite(context.Background(), h, Request{Mode: "polish", Text: "x"})
		e.read()
		if m := e.read(); m["type"] != "rewrite.cancel" {
			t.Fatalf("got %v", m)
		}
		if got := <-done; !errors.Is(got.err, ErrTimeout) {
			t.Fatalf("got %v", got.err)
		}
	})

	t.Run("DSK-31: two browsers: the last welcome is used; when it goes, the other", func(t *testing.T) {
		changes := make(chan Status, 16)
		h := New(info, func(s Status) { changes <- s })
		chrome := connect(t, h)
		chrome.welcome("chrome")
		firefox := connect(t, h)
		firefox.welcome("firefox")
		waitFor(t, func() bool { return h.Status().Browser == "firefox" && h.Status().Browsers == 2 })
		done := rewrite(context.Background(), h, Request{Mode: "polish", Text: "x"})
		id := firefox.read()["id"]
		firefox.send(map[string]any{"type": "rewrite.done", "id": id, "text": "y", "changed": true, "incomplete": false, "warnings": []string{}})
		if got := <-done; got.err != nil {
			t.Fatal(got.err)
		}
		firefox.conn.Close()
		waitFor(t, func() bool { return h.Status().Browser == "chrome" && h.Status().Browsers == 1 })
		if len(changes) == 0 {
			t.Fatal("no change reported")
		}
	})

	t.Run("DSK-32: another protocol: no rewrites, and the status says which to update", func(t *testing.T) {
		h := New(info, nil)
		e := connect(t, h)
		e.send(welcome("chrome", protocol.Version+1))
		e.read() // hello: Nib learns the helper's protocol too
		waitFor(t, func() bool { return h.Status().State == UpdateHelper })
		if _, err := h.Rewrite(context.Background(), Request{Mode: "polish", Text: "x"}, nil); !errors.Is(err, ErrUpdate) {
			t.Fatalf("got %v", err)
		}
	})

	t.Run("DSK-33: invalid messages are dropped; the connection stays", func(t *testing.T) {
		h := New(info, nil)
		e := connect(t, h)
		for _, bad := range []string{`null`, `{"type":"welcome"}`, `{"type":"rewrite.done","id":"r-1"}`, `nope`} {
			nm.Write(e.conn, []byte(bad), protocol.MaxMessageBytes)
		}
		e.welcome("chrome")
		waitFor(t, func() bool { return h.Status().State == Ready })
	})

	t.Run("DSK-02: a hotkey change reaches every browser as a new hello", func(t *testing.T) {
		h := New(info, nil)
		e := connect(t, h)
		e.welcome("chrome")
		next := info
		next.HotkeyState = "taken"
		go h.SetInfo(next)
		if m := e.read(); m["type"] != "hello" || m["hotkeyState"] != "taken" {
			t.Fatalf("got %v", m)
		}
	})

	t.Run("DSK-19: Open settings asks the browser", func(t *testing.T) {
		h := New(info, nil)
		if err := h.OpenOptions("key"); !errors.Is(err, ErrNoBrowser) {
			t.Fatalf("got %v", err)
		}
		e := connect(t, h)
		e.welcome("chrome")
		go h.OpenOptions("key")
		if m := e.read(); m["type"] != "options.open" || m["section"] != "key" {
			t.Fatalf("got %v", m)
		}
	})
}
