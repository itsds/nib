// Package bridge is the role the browser starts (docs/PLAN.md, Phase 6b): it
// relays native-messaging frames between Nib's background (stdin and stdout)
// and the tray's socket. It reads no message but its own status: it tells Nib
// whether the tray is there, and keeps trying to reach it every few seconds,
// so the tray can start after the browser (DSK-26). It ends when the browser
// closes stdin, and starts no other process.
package bridge

import (
	"errors"
	"io"
	"net"
	"sync"
	"time"

	"github.com/itsds/nib/helper/internal/nm"
	"github.com/itsds/nib/helper/internal/protocol"
	"github.com/itsds/nib/helper/internal/version"
)

// DefaultRetry: 2 s, then a little longer each time, at most 10 s.
var DefaultRetry = []time.Duration{2 * time.Second, 4 * time.Second, 6 * time.Second, 8 * time.Second, 10 * time.Second}

// Options are the bridge's ends.
type Options struct {
	// In is the browser's side: stdin.
	In io.Reader
	// Out is the browser's side: stdout.
	Out io.Writer
	// Dial connects to the tray.
	Dial func() (net.Conn, error)
	// Retry is the wait between attempts to reach the tray; the last repeats.
	Retry []time.Duration
	// Log gets short status lines, never a message's content.
	Log func(string)
}

type bridge struct {
	opts  Options
	outMu sync.Mutex
	mu    sync.Mutex
	conn  net.Conn
	stop  chan struct{}
}

// Run relays until the browser closes stdin or stdout fails.
func Run(opts Options) error {
	if len(opts.Retry) == 0 {
		opts.Retry = DefaultRetry
	}
	if opts.Log == nil {
		opts.Log = func(string) {}
	}
	b := &bridge{opts: opts, stop: make(chan struct{})}
	trayDone := make(chan error, 1)
	go func() { trayDone <- b.trayLoop() }()
	err := b.browserLoop()
	close(b.stop)
	b.closeConn()
	if trayErr := <-trayDone; err == nil {
		err = trayErr
	}
	return err
}

func (b *bridge) setConn(conn net.Conn) {
	b.mu.Lock()
	b.conn = conn
	b.mu.Unlock()
}

func (b *bridge) currentConn() net.Conn {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.conn
}

func (b *bridge) closeConn() {
	b.mu.Lock()
	conn := b.conn
	b.conn = nil
	b.mu.Unlock()
	if conn != nil {
		conn.Close()
	}
}

func (b *bridge) toBrowser(payload []byte) error {
	b.outMu.Lock()
	defer b.outMu.Unlock()
	return nm.Write(b.opts.Out, payload, protocol.MaxMessageBytes)
}

func (b *bridge) status(state string) error {
	payload, err := protocol.Encode(&protocol.Bridge{
		Type: "bridge", State: state, Version: version.Version, Protocol: protocol.Version,
	})
	if err != nil {
		return err
	}
	b.opts.Log("bridge: " + state)
	return b.toBrowser(payload)
}

// browserLoop: frames from Nib go to the tray, or nowhere while it is away.
func (b *bridge) browserLoop() error {
	for {
		payload, err := nm.Read(b.opts.In, protocol.MaxMessageBytes)
		if errors.Is(err, nm.ErrTooLarge) {
			b.opts.Log("bridge: dropped an oversized message from the browser")
			continue
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		conn := b.currentConn()
		if conn == nil {
			b.opts.Log("bridge: dropped a message: the tray isn't there")
			continue
		}
		if err := nm.Write(conn, payload, protocol.MaxMessageBytes); err != nil {
			// The tray went away; trayLoop notices and says so.
			conn.Close()
		}
	}
}

// trayLoop connects to the tray, relays its frames, and reconnects.
func (b *bridge) trayLoop() error {
	state := ""
	attempt := 0
	for {
		select {
		case <-b.stop:
			return nil
		default:
		}
		conn, err := b.opts.Dial()
		if err != nil {
			if state != "waiting" {
				state = "waiting"
				if err := b.status(state); err != nil {
					return err
				}
			}
			delay := b.opts.Retry[min(attempt, len(b.opts.Retry)-1)]
			attempt++
			timer := time.NewTimer(delay)
			select {
			case <-b.stop:
				timer.Stop()
				return nil
			case <-timer.C:
			}
			continue
		}
		attempt = 0
		b.setConn(conn)
		select {
		case <-b.stop:
			// The browser went while we connected.
			b.closeConn()
			return nil
		default:
		}
		state = "connected"
		if err := b.status(state); err != nil {
			b.closeConn()
			return err
		}
		for {
			payload, err := nm.Read(conn, protocol.MaxMessageBytes)
			if errors.Is(err, nm.ErrTooLarge) {
				b.opts.Log("bridge: dropped an oversized message from the tray")
				continue
			}
			if err != nil {
				break
			}
			if err := b.toBrowser(payload); err != nil {
				b.closeConn()
				return err
			}
		}
		b.closeConn()
		select {
		case <-b.stop:
			return nil
		default:
		}
		// The tray went: Nib sends `welcome` again to the next one.
		state = "waiting"
		if err := b.status(state); err != nil {
			return err
		}
	}
}
