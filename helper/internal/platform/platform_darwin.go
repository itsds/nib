//go:build darwin && cgo

package platform

/*
#cgo CFLAGS: -x objective-c -fobjc-arc -mmacosx-version-min=12.0
#cgo LDFLAGS: -framework Cocoa -framework Carbon -framework ApplicationServices -mmacosx-version-min=12.0
#include <stdlib.h>
#include "platform_darwin.h"
*/
import "C"

import (
	"context"
	"errors"
	"image/color"
	"os"
	"runtime"
	"sync"
	"unsafe"

	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/hotkey"
	"github.com/itsds/nib/helper/internal/protocol"
)

// AppKit runs on the main thread: keep the main goroutine on it.
func init() { runtime.LockOSThread() }

const (
	hotkeyID = 1
	escapeID = 2
)

type macPlatform struct {
	mu        sync.Mutex
	menu      func() []MenuItem
	items     []MenuItem
	start     func()
	onPress   func()
	onEscape  func()
	readOnce  func()
	armed     bool
	progress  map[int]func()
	nextToken int
}

var mac = &macPlatform{progress: map[int]func(){}}

// New is the macOS layer.
func New() (Platform, error) { return mac, nil }

func (p *macPlatform) token() C.int {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.nextToken++
	return C.int(p.nextToken)
}

// whileOpen closes a window or menu when ctx ends.
func whileOpen(ctx context.Context, token C.int) func() {
	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			C.nib_cancel(token)
		case <-done:
		}
	}()
	return func() { close(done) }
}

type cStrings struct{ ptrs []*C.char }

func (c *cStrings) add(s string) *C.char {
	p := C.CString(s)
	c.ptrs = append(c.ptrs, p)
	return p
}

func (c *cStrings) free() {
	for _, p := range c.ptrs {
		C.free(unsafe.Pointer(p))
	}
}

// array makes a C array of C strings (in C memory, freed with the rest).
func (c *cStrings) array(values []string) **C.char {
	size := C.size_t(len(values)) * C.size_t(unsafe.Sizeof((*C.char)(nil)))
	if size == 0 {
		size = 1
	}
	block := (**C.char)(C.malloc(size))
	c.ptrs = append(c.ptrs, (*C.char)(unsafe.Pointer(block)))
	slots := unsafe.Slice(block, len(values))
	for i, v := range values {
		slots[i] = c.add(v)
	}
	return block
}

// --- the loop and the menu ---

func (p *macPlatform) Run(menu func() []MenuItem, start func()) error {
	p.mu.Lock()
	p.menu, p.start = menu, start
	p.mu.Unlock()
	icon := IconPNG(36, color.NRGBA{0, 0, 0, 0xff})
	C.nib_set_icon(unsafe.Pointer(&icon[0]), C.int(len(icon)))
	C.nib_run()
	return nil
}

func (p *macPlatform) Quit() { C.nib_quit() }

//export nibStart
func nibStart() {
	mac.mu.Lock()
	start := mac.start
	mac.mu.Unlock()
	if start != nil {
		start()
	}
}

//export nibMenuBuild
func nibMenuBuild() {
	mac.mu.Lock()
	build := mac.menu
	mac.mu.Unlock()
	if build == nil {
		return
	}
	items := build()
	mac.mu.Lock()
	mac.items = items
	mac.mu.Unlock()
	for i, item := range items {
		if item.Separator {
			C.nib_menu_separator()
			continue
		}
		label := C.CString(item.Label)
		enabled := C.int(0)
		if !item.Disabled && item.Action != nil {
			enabled = 1
		}
		C.nib_menu_add(label, enabled, C.int(i))
		C.free(unsafe.Pointer(label))
	}
}

//export nibMenuAction
func nibMenuAction(tag C.int) {
	mac.mu.Lock()
	items := mac.items
	mac.mu.Unlock()
	if i := int(tag); i >= 0 && i < len(items) && items[i].Action != nil {
		go items[i].Action()
	}
}

// --- hotkeys (DSK-02) ---

//export nibHotkey
func nibHotkey(id C.int) {
	mac.mu.Lock()
	press, escape := mac.onPress, mac.onEscape
	mac.mu.Unlock()
	switch {
	case id == hotkeyID && press != nil:
		press()
	case id == escapeID && escape != nil:
		escape()
	}
}

func (p *macPlatform) RegisterHotkey(h hotkey.Hotkey, onPress func()) error {
	code, mods := h.Mac()
	switch C.nib_register_hotkey(hotkeyID, C.uint32_t(code), C.uint32_t(mods)) {
	case 0:
		p.mu.Lock()
		p.onPress = onPress
		p.mu.Unlock()
		return nil
	case 1:
		return ErrHotkeyTaken
	}
	return errors.New("platform: RegisterEventHotKey failed")
}

func (p *macPlatform) UnregisterHotkey() {
	C.nib_unregister_hotkey(hotkeyID)
	p.mu.Lock()
	p.onPress = nil
	p.mu.Unlock()
}

// --- flow.System ---

func (p *macPlatform) Foreground() flow.Foreground {
	var pid C.int32_t
	var window C.uint32_t
	if C.nib_frontmost(&pid, &window) == 0 {
		return flow.Foreground{}
	}
	fg := flow.Foreground{Window: flow.Window(uint64(uint32(pid))<<32 | uint64(window))}
	if int(pid) == os.Getpid() {
		fg.Self = true
		return fg
	}
	fg.SecureInput = C.nib_secure_input() != 0
	fg.Password = C.nib_focused_secure_field() != 0
	return fg
}

func (p *macPlatform) Accessibility() bool        { return C.nib_trusted() != 0 }
func (p *macPlatform) OpenAccessibilitySettings() { C.nib_open_accessibility() }
func (p *macPlatform) ModifiersHeld() bool        { return C.nib_modifiers_held() != 0 }

func chord(key string) error {
	code, _ := hotkey.KeyCode(key, "darwin")
	if C.nib_send_chord(C.uint16_t(code)) != 0 {
		return errors.New("platform: Nib Helper needs Accessibility to press keys")
	}
	return nil
}

func (p *macPlatform) SendCopy() error { return chord("C") }

func (p *macPlatform) SendPaste() error {
	p.mu.Lock()
	p.armed = true
	p.mu.Unlock()
	return chord("V")
}

func (p *macPlatform) Activate(w flow.Window) bool {
	return C.nib_activate(C.int32_t(uint32(uint64(w)>>32)), C.uint32_t(uint32(w))) != 0
}

// --- flow.Clipboard ---

type macSnapshot struct{ handle unsafe.Pointer }

func (p *macPlatform) Save() (flow.Snapshot, error) {
	s := &macSnapshot{handle: C.nib_clip_save()}
	runtime.SetFinalizer(s, func(s *macSnapshot) { C.nib_clip_release(s.handle) })
	return s, nil
}

func (p *macPlatform) Restore(s flow.Snapshot) error {
	if snap, ok := s.(*macSnapshot); ok && snap != nil {
		C.nib_clip_restore(snap.handle)
		runtime.KeepAlive(snap)
	}
	return nil
}

func (p *macPlatform) Seq() uint64 { return uint64(C.nib_clip_seq()) }

func (p *macPlatform) Text() (string, error) {
	text := C.nib_clip_text()
	if text == nil {
		return "", nil
	}
	defer C.free(unsafe.Pointer(text))
	return C.GoString(text), nil
}

//export nibClipboardRead
func nibClipboardRead() {
	mac.mu.Lock()
	read, armed := mac.readOnce, mac.armed
	mac.mu.Unlock()
	// A clipboard manager's read before the paste keys isn't the paste.
	if armed && read != nil {
		read()
	}
}

func (p *macPlatform) Offer(text string) (<-chan struct{}, error) {
	read := make(chan struct{})
	var once sync.Once
	p.mu.Lock()
	p.readOnce = func() { once.Do(func() { close(read) }) }
	p.armed = false
	p.mu.Unlock()
	c := C.CString(text)
	defer C.free(unsafe.Pointer(c))
	C.nib_clip_offer(c)
	return read, nil
}

func (p *macPlatform) Put(text string) error {
	c := C.CString(text)
	defer C.free(unsafe.Pointer(c))
	C.nib_clip_put(c)
	return nil
}

// --- flow.UI ---

func (p *macPlatform) ChooseMode(ctx context.Context, modes []protocol.Mode) string {
	var c cStrings
	defer c.free()
	labels := make([]string, len(modes))
	for i, m := range modes {
		labels[i] = m.Label
	}
	token := p.token()
	stop := whileOpen(ctx, token)
	chosen := int(C.nib_choose_mode(c.array(labels), C.int(len(labels)), token))
	stop()
	if chosen < 1 || chosen > len(modes) || ctx.Err() != nil {
		return ""
	}
	return modes[chosen-1].ID
}

func (p *macPlatform) Ask(ctx context.Context, title, label, initial string) (string, bool) {
	var c cStrings
	defer c.free()
	token := p.token()
	stop := whileOpen(ctx, token)
	var ok C.int
	text := C.nib_ask(c.add(title), c.add(label), c.add(initial), token, &ok)
	stop()
	if text == nil {
		return "", false
	}
	defer C.free(unsafe.Pointer(text))
	return C.GoString(text), ok != 0 && ctx.Err() == nil
}

func (p *macPlatform) Choose(ctx context.Context, title, text string, buttons []string) int {
	var c cStrings
	defer c.free()
	token := p.token()
	stop := whileOpen(ctx, token)
	result := int(C.nib_choose(c.add(title), c.add(text), c.array(buttons), C.int(len(buttons)), token))
	stop()
	if ctx.Err() != nil {
		return -1
	}
	return result
}

func (p *macPlatform) Notify(title, text string) {
	var c cStrings
	defer c.free()
	C.nib_notify(c.add(title), c.add(text))
}

//export nibProgressCancel
func nibProgressCancel(id C.int) {
	mac.mu.Lock()
	cancel := mac.progress[int(id)]
	mac.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

type macProgress struct {
	id   int
	once sync.Once
}

// Progress shows a small panel with Cancel; Esc cancels too while it shows
// (DSK-04).
func (p *macPlatform) Progress(text string, cancel func()) flow.Progress {
	id := int(p.token())
	p.mu.Lock()
	p.progress[id] = cancel
	p.onEscape = cancel
	p.mu.Unlock()
	code, _ := hotkey.KeyCode("Esc", "darwin")
	C.nib_register_hotkey(escapeID, C.uint32_t(code), 0)
	c := C.CString(text)
	defer C.free(unsafe.Pointer(c))
	C.nib_progress_show(C.int(id), c)
	return &macProgress{id: id}
}

func (w *macProgress) Update(text string) {
	c := C.CString(text)
	defer C.free(unsafe.Pointer(c))
	C.nib_progress_update(C.int(w.id), c)
}

func (w *macProgress) Close() {
	w.once.Do(func() {
		C.nib_unregister_hotkey(escapeID)
		mac.mu.Lock()
		delete(mac.progress, w.id)
		mac.onEscape = nil
		mac.mu.Unlock()
		C.nib_progress_close(C.int(w.id))
	})
}

// --- for the tests on the macOS runner (cgo can't be used in _test.go) ---

func clipboardHas(kind string) bool {
	c := C.CString(kind)
	defer C.free(unsafe.Pointer(c))
	return C.nib_clip_has(c) != 0
}

func firstSystemShortcut() (code, mods uint32, ok bool) {
	var c, m C.uint32_t
	if C.nib_first_symbolic(&c, &m) == 0 {
		return 0, 0, false
	}
	return uint32(c), uint32(m), true
}

func registerRaw(id int, code, mods uint32) int {
	return int(C.nib_register_hotkey(C.int(id), C.uint32_t(code), C.uint32_t(mods)))
}
