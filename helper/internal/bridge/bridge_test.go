package bridge

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/itsds/nib/helper/internal/nm"
	"github.com/itsds/nib/helper/internal/protocol"
)

// harness: the browser's pipes, and a tray socket the test can open and close.
type harness struct {
	t          *testing.T
	toBridge   *io.PipeWriter
	fromBridge *io.PipeReader
	path       string
	done       chan error
	frames     chan []byte
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	dir, err := os.MkdirTemp("", "nibb")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	h := &harness{t: t, toBridge: inW, fromBridge: outR, path: filepath.Join(dir, "s"), done: make(chan error, 1), frames: make(chan []byte, 32)}
	go func() {
		h.done <- Run(Options{
			In:    inR,
			Out:   outW,
			Dial:  func() (net.Conn, error) { return net.DialTimeout("unix", h.path, time.Second) },
			Retry: []time.Duration{10 * time.Millisecond},
			// Silence for 1.5 s means the tray is gone: well within next()'s wait.
			Keepalive: 500 * time.Millisecond,
		})
		outW.Close()
	}()
	go func() {
		for {
			frame, err := nm.Read(outR, protocol.MaxMessageBytes)
			if err != nil {
				close(h.frames)
				return
			}
			h.frames <- frame
		}
	}()
	return h
}

func (h *harness) next() map[string]any {
	h.t.Helper()
	select {
	case frame, ok := <-h.frames:
		if !ok {
			h.t.Fatal("the bridge stopped")
		}
		var m map[string]any
		if err := json.Unmarshal(frame, &m); err != nil {
			h.t.Fatal(err)
		}
		return m
	case <-time.After(3 * time.Second):
		h.t.Fatal("no message from the bridge")
	}
	return nil
}

// fromBridge reads the next frame the tray gets, skipping the bridge's keepalives.
func fromBridge(t *testing.T, conn net.Conn) ([]byte, error) {
	t.Helper()
	conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		frame, err := nm.Read(conn, 1<<20)
		if err != nil || len(frame) > 0 {
			return frame, err
		}
	}
}

// tray listens once and returns the bridge's connection.
func (h *harness) tray() (net.Listener, <-chan net.Conn) {
	h.t.Helper()
	l, err := net.Listen("unix", h.path)
	if err != nil {
		h.t.Fatal(err)
	}
	conns := make(chan net.Conn, 4)
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			conns <- c
		}
	}()
	return l, conns
}

func TestBridge(t *testing.T) {
	t.Run("DSK-26: no tray: waiting; the tray starts: connected; frames go both ways", func(t *testing.T) {
		h := newHarness(t)
		if m := h.next(); m["type"] != "bridge" || m["state"] != "waiting" || m["protocol"] != float64(protocol.Version) {
			t.Fatalf("first message %v", m)
		}
		l, conns := h.tray()
		defer l.Close()
		if m := h.next(); m["state"] != "connected" {
			t.Fatalf("want connected, got %v", m)
		}
		conn := <-conns
		// Nib -> tray
		if err := nm.Write(h.toBridge, []byte(`{"type":"welcome"}`), 1<<20); err != nil {
			t.Fatal(err)
		}
		got, err := fromBridge(t, conn)
		if err != nil || string(got) != `{"type":"welcome"}` {
			t.Fatalf("tray got %q, %v", got, err)
		}
		// tray -> Nib
		nm.Write(conn, []byte(`{"type":"hello"}`), 1<<20)
		if m := h.next(); m["type"] != "hello" {
			t.Fatalf("Nib got %v", m)
		}

		// The tray quits, then starts again.
		conn.Close()
		if m := h.next(); m["state"] != "waiting" {
			t.Fatalf("want waiting, got %v", m)
		}
		if m := h.next(); m["state"] != "connected" {
			t.Fatalf("want connected again, got %v", m)
		}
		h.toBridge.Close()
		if err := <-h.done; err != nil {
			t.Fatal(err)
		}
	})

	t.Run("DSK-29: the browser closing ends the bridge and closes the tray's side", func(t *testing.T) {
		h := newHarness(t)
		l, conns := h.tray()
		defer l.Close()
		h.next()
		conn := <-conns
		h.toBridge.Close()
		if err := <-h.done; err != nil {
			t.Fatal(err)
		}
		if _, err := fromBridge(t, conn); !errors.Is(err, io.EOF) {
			t.Fatalf("want EOF on the tray's side, got %v", err)
		}
	})

	t.Run("DSK-33: an oversized message from the browser is dropped; the next goes through", func(t *testing.T) {
		h := newHarness(t)
		l, conns := h.tray()
		defer l.Close()
		h.next()
		conn := <-conns
		var wg sync.WaitGroup
		wg.Add(1)
		go func() {
			defer wg.Done()
			big := make([]byte, protocol.MaxMessageBytes+1)
			nm.Write(h.toBridge, big, len(big))
			nm.Write(h.toBridge, []byte(`{"type":"ok"}`), 1<<20)
		}()
		got, err := fromBridge(t, conn)
		if err != nil || string(got) != `{"type":"ok"}` {
			t.Fatalf("got %q, %v", got, err)
		}
		wg.Wait()
		h.toBridge.Close()
		<-h.done
	})

	t.Run("messages for a tray that isn't there are dropped, not queued", func(t *testing.T) {
		h := newHarness(t)
		h.next() // waiting
		nm.Write(h.toBridge, []byte(`{"type":"welcome"}`), 1<<20)
		l, conns := h.tray()
		defer l.Close()
		h.next() // connected
		conn := <-conns
		nm.Write(h.toBridge, []byte(`{"type":"second"}`), 1<<20)
		got, _ := fromBridge(t, conn)
		if string(got) != `{"type":"second"}` {
			t.Fatalf("got %q", got)
		}
		h.toBridge.Close()
		<-h.done
	})
	t.Run("DSK-26: a tray that goes silent, its close never reported, is taken as gone: waiting, then connected again", func(t *testing.T) {
		h := newHarness(t)
		h.next() // waiting
		l, conns := h.tray()
		defer l.Close()
		if m := h.next(); m["state"] != "connected" {
			t.Fatalf("want connected, got %v", m)
		}
		conn := <-conns // kept open, and never a keepalive from it
		defer conn.Close()
		start := time.Now()
		if m := h.next(); m["state"] != "waiting" {
			t.Fatalf("want waiting, got %v", m)
		}
		if waited := time.Since(start); waited < time.Second {
			t.Fatalf("gave up after %v, before three keepalives", waited)
		}
		if m := h.next(); m["state"] != "connected" {
			t.Fatalf("want connected again, got %v", m)
		}
		h.toBridge.Close()
		<-h.done
	})

	t.Run("keepalives: the bridge sends its own to the tray and never passes the tray's to Nib", func(t *testing.T) {
		h := newHarness(t)
		h.next() // waiting
		l, conns := h.tray()
		defer l.Close()
		h.next() // connected
		conn := <-conns
		conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		if frame, err := nm.Read(conn, 1<<20); err != nil || len(frame) != 0 {
			t.Fatalf("want an empty keepalive, got %q, %v", frame, err)
		}
		nm.Write(conn, nil, 1<<20)
		nm.Write(conn, []byte(`{"type":"hello"}`), 1<<20)
		if m := h.next(); m["type"] != "hello" {
			t.Fatalf("Nib got %v", m)
		}
		h.toBridge.Close()
		<-h.done
	})
}
