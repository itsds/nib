// Package hub is the tray's end of the socket (docs/PLAN.md, Phase 6b). Every
// bridge that connects is a browser with Nib; the one whose `welcome` came
// last is used, and when it goes, the one before (DSK-31). A rewrite is one
// request with an ID; its answers are routed back to the caller, and a
// cancel, a time-out or the bridge going away ends it (DSK-04, DSK-29).
package hub

import (
	"context"
	"errors"
	"fmt"
	"net"
	"sync"
	"time"

	"github.com/itsds/nib/helper/internal/nm"
	"github.com/itsds/nib/helper/internal/protocol"
	"github.com/itsds/nib/helper/internal/version"
)

// Info is what the tray says about itself in `hello`.
type Info struct {
	OS            string
	Hotkey        string
	HotkeyState   string
	Accessibility string
}

// State is whether a browser with Nib can rewrite.
type State int

const (
	// NoBrowser: no browser with Nib is connected (DSK-25).
	NoBrowser State = iota
	// Ready: rewrites can go.
	Ready
	// UpdateHelper: Nib speaks a newer protocol (DSK-32).
	UpdateHelper
	// UpdateNib: Nib speaks an older protocol (DSK-32).
	UpdateNib
)

// Status is what the tray menu and the flow need to know.
type Status struct {
	State State
	// Browser is "chrome" or "firefox" once a browser said welcome.
	Browser string
	// Browsers is how many are connected.
	Browsers int
	Welcome  protocol.Welcome
}

// Request is one rewrite.
type Request struct {
	Mode              string
	Text              string
	Instruction       string
	ConfirmOverBudget bool
}

// Result is a finished rewrite, after the extension's review.
type Result struct {
	Text       string
	Changed    bool
	Incomplete bool
	Warnings   []string
}

// RewriteError is a rewrite Nib couldn't do, in its words.
type RewriteError struct {
	Code        string
	Message     string
	Section     string
	CanOverride bool
}

func (e *RewriteError) Error() string { return "nib: " + e.Code }

var (
	// ErrNoBrowser: no browser with Nib is connected (DSK-25).
	ErrNoBrowser = errors.New("hub: no browser with Nib is connected")
	// ErrConnectionLost: the browser went during the rewrite (DSK-29).
	ErrConnectionLost = errors.New("hub: the connection to the browser was lost")
	// ErrTimeout: no answer in time.
	ErrTimeout = errors.New("hub: the browser didn't answer in time")
	// ErrUpdate: the protocols differ (DSK-32).
	ErrUpdate = errors.New("hub: the helper and Nib need the same version")
)

// Event is a step of a running rewrite, for the progress window.
type Event struct {
	// Thinking: the model is thinking. Otherwise Chars arrived so far.
	Thinking bool
	Chars    int
}

// DefaultTimeout: the extension gives up after 90 s (REWRITE_TIMEOUT_MS) and
// says so; this is in case it can't.
const DefaultTimeout = 150 * time.Second

type bridgeConn struct {
	conn    net.Conn
	writeMu sync.Mutex
	welcome *protocol.Welcome
	order   uint64
	// silence is how long the bridge may say nothing: three keepalives.
	silence time.Duration
}

func (b *bridgeConn) send(message any) error {
	payload, err := protocol.Encode(message)
	if err != nil {
		return err
	}
	return b.write(payload)
}

// write sends one frame; a bridge that doesn't take it in time is gone.
func (b *bridgeConn) write(payload []byte) error {
	b.writeMu.Lock()
	defer b.writeMu.Unlock()
	_ = b.conn.SetWriteDeadline(time.Now().Add(b.silence))
	return nm.Write(b.conn, payload, protocol.MaxMessageBytes)
}

type call struct {
	bridge *bridgeConn
	events chan Event
	final  chan any
}

// Hub holds the connected bridges and the running rewrite.
type Hub struct {
	mu      sync.Mutex
	info    Info
	bridges []*bridgeConn
	order   uint64
	nextID  uint64
	calls   map[string]*call
	timeout time.Duration
	// keepalive: how often each bridge gets an empty frame (protocol.Keepalive).
	keepalive time.Duration
	onChange  func(Status)
}

// New makes a hub. onChange, if set, is called (in its own goroutine) when
// the connection's state changes: the tray menu shows it.
func New(info Info, onChange func(Status)) *Hub {
	return &Hub{info: info, calls: map[string]*call{}, timeout: DefaultTimeout, keepalive: protocol.Keepalive, onChange: onChange}
}

// SetKeepalive changes how often bridges get a keepalive (tests).
func (h *Hub) SetKeepalive(d time.Duration) {
	h.mu.Lock()
	h.keepalive = d
	h.mu.Unlock()
}

// SetTimeout changes the safety time-out (tests).
func (h *Hub) SetTimeout(d time.Duration) {
	h.mu.Lock()
	h.timeout = d
	h.mu.Unlock()
}

// Serve accepts bridges until the listener closes.
func (h *Hub) Serve(l net.Listener) error {
	for {
		conn, err := l.Accept()
		if err != nil {
			return err
		}
		go h.ServeConn(conn)
	}
}

func (h *Hub) hello() *protocol.Hello {
	return &protocol.Hello{
		Type: "hello", Version: version.Version, Protocol: protocol.Version,
		OS: h.info.OS, Hotkey: h.info.Hotkey, HotkeyState: h.info.HotkeyState, Accessibility: h.info.Accessibility,
	}
}

// SetInfo changes what `hello` says (the hotkey changed) and tells every
// browser, so Options shows it.
func (h *Hub) SetInfo(info Info) {
	h.mu.Lock()
	h.info = info
	hello := h.hello()
	var targets []*bridgeConn
	for _, b := range h.bridges {
		if b.welcome != nil {
			targets = append(targets, b)
		}
	}
	h.mu.Unlock()
	for _, b := range targets {
		_ = b.send(hello)
	}
}

// ServeConn talks to one bridge until it goes: it closes, a write fails, or
// it says nothing (not even a keepalive) for three keepalives (DSK-29).
func (h *Hub) ServeConn(conn net.Conn) {
	h.mu.Lock()
	keepalive := h.keepalive
	b := &bridgeConn{conn: conn, silence: 3 * keepalive}
	h.bridges = append(h.bridges, b)
	h.mu.Unlock()
	defer h.drop(b)
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		ticker := time.NewTicker(keepalive)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				if err := b.write(nil); err != nil {
					conn.Close()
					return
				}
			}
		}
	}()
	for {
		_ = conn.SetReadDeadline(time.Now().Add(b.silence))
		payload, err := nm.Read(conn, protocol.MaxMessageBytes)
		if errors.Is(err, nm.ErrTooLarge) {
			continue // DSK-33
		}
		if err != nil {
			return
		}
		if len(payload) == 0 {
			continue // the bridge's keepalive
		}
		message, err := protocol.DecodeToHelper(payload)
		if err != nil {
			continue // DSK-33: dropped, the connection stays
		}
		h.handle(b, message)
	}
}

func (h *Hub) handle(b *bridgeConn, message any) {
	switch m := message.(type) {
	case *protocol.Welcome:
		h.mu.Lock()
		h.order++
		b.welcome = m
		b.order = h.order
		hello := h.hello()
		h.mu.Unlock()
		_ = b.send(hello)
		h.changed()
	case *protocol.Thinking:
		h.event(b, m.ID, Event{Thinking: true})
	case *protocol.Progress:
		h.event(b, m.ID, Event{Chars: m.Chars})
	case *protocol.Done:
		h.finish(b, m.ID, m)
	case *protocol.Error:
		h.finish(b, m.ID, m)
	}
}

func (h *Hub) lookup(b *bridgeConn, id string) *call {
	h.mu.Lock()
	defer h.mu.Unlock()
	c := h.calls[id]
	if c == nil || c.bridge != b {
		return nil
	}
	return c
}

func (h *Hub) event(b *bridgeConn, id string, event Event) {
	if c := h.lookup(b, id); c != nil {
		select {
		case c.events <- event:
		default: // progress only: a newer count follows
		}
	}
}

func (h *Hub) finish(b *bridgeConn, id string, message any) {
	if c := h.lookup(b, id); c != nil {
		select {
		case c.final <- message:
		default:
		}
	}
}

func (h *Hub) drop(b *bridgeConn) {
	b.conn.Close()
	h.mu.Lock()
	for i, other := range h.bridges {
		if other == b {
			h.bridges = append(h.bridges[:i], h.bridges[i+1:]...)
			break
		}
	}
	var lost []*call
	for _, c := range h.calls {
		if c.bridge == b {
			lost = append(lost, c)
		}
	}
	h.mu.Unlock()
	for _, c := range lost {
		select {
		case c.final <- ErrConnectionLost:
		default:
		}
	}
	h.changed()
}

func (h *Hub) changed() {
	if h.onChange == nil {
		return
	}
	status := h.Status()
	go h.onChange(status)
}

// active is the bridge whose welcome came last.
func (h *Hub) active() *bridgeConn {
	var best *bridgeConn
	for _, b := range h.bridges {
		if b.welcome != nil && (best == nil || b.order > best.order) {
			best = b
		}
	}
	return best
}

// Status says whether a rewrite can go, and to which browser.
func (h *Hub) Status() Status {
	h.mu.Lock()
	defer h.mu.Unlock()
	connected := 0
	for _, b := range h.bridges {
		if b.welcome != nil {
			connected++
		}
	}
	b := h.active()
	if b == nil {
		return Status{State: NoBrowser}
	}
	status := Status{State: Ready, Browser: b.welcome.Browser, Browsers: connected, Welcome: *b.welcome}
	switch {
	case b.welcome.Protocol > protocol.Version:
		status.State = UpdateHelper
	case b.welcome.Protocol < protocol.Version:
		status.State = UpdateNib
	}
	return status
}

// OpenOptions asks the browser to open Options at a section.
func (h *Hub) OpenOptions(section string) error {
	h.mu.Lock()
	b := h.active()
	h.mu.Unlock()
	if b == nil {
		return ErrNoBrowser
	}
	return b.send(&protocol.OptionsOpen{Type: "options.open", Section: section})
}

// Rewrite sends a rewrite and waits for its end. onEvent sees its progress.
// Cancelling ctx sends a cancel (DSK-04) and returns ctx's error.
func (h *Hub) Rewrite(ctx context.Context, req Request, onEvent func(Event)) (Result, error) {
	h.mu.Lock()
	b := h.active()
	if b == nil {
		h.mu.Unlock()
		return Result{}, ErrNoBrowser
	}
	if b.welcome.Protocol != protocol.Version {
		h.mu.Unlock()
		return Result{}, ErrUpdate
	}
	h.nextID++
	id := fmt.Sprintf("r-%d", h.nextID)
	c := &call{bridge: b, events: make(chan Event, 1), final: make(chan any, 1)}
	h.calls[id] = c
	timeout := h.timeout
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.calls, id)
		h.mu.Unlock()
	}()

	start := &protocol.RewriteStart{
		Type: "rewrite.start", ID: id, Mode: req.Mode, Text: req.Text,
		Instruction: req.Instruction, ConfirmOverBudget: req.ConfirmOverBudget,
	}
	if err := b.send(start); err != nil {
		return Result{}, ErrConnectionLost
	}
	cancel := func() { _ = b.send(&protocol.RewriteCancel{Type: "rewrite.cancel", ID: id}) }
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			cancel()
			return Result{}, ctx.Err()
		case <-timer.C:
			cancel()
			return Result{}, ErrTimeout
		case event := <-c.events:
			if onEvent != nil {
				onEvent(event)
			}
		case final := <-c.final:
			switch m := final.(type) {
			case *protocol.Done:
				return Result{Text: m.Text, Changed: m.Changed, Incomplete: m.Incomplete, Warnings: m.Warnings}, nil
			case *protocol.Error:
				return Result{}, &RewriteError{
					Code: m.Code, Message: m.Message, Section: m.Section,
					CanOverride: m.CanOverride != nil && *m.CanOverride,
				}
			case error:
				return Result{}, m
			}
		}
	}
}
