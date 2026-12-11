//go:build windows

package platform

import (
	"context"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"

	"github.com/itsds/nib/helper/internal/flow"
	"github.com/itsds/nib/helper/internal/hotkey"
	"github.com/itsds/nib/helper/internal/protocol"
)

// The Windows layer (docs/PLAN.md, Phase 6b, task 6b.10). One thread, the
// one Run locks, owns every window: the hidden main window (tray icon,
// hotkeys, the clipboard's delayed rendering), the menus, the dialogs and
// the progress window. Calls from other goroutines are queued to it.

// mandatoryHighRID is SECURITY_MANDATORY_HIGH_RID: an administrator's process.
const mandatoryHighRID = 0x3000

const (
	hotkeyID = 1
	escapeID = 2
	trayID   = 1
)

type winPlatform struct {
	mu       sync.Mutex
	calls    []func()
	main     windows.HWND
	tid      uint32
	icon     windows.Handle
	menu     func() []MenuItem
	onPress  func()
	onEscape func()
	running  bool
	quitting bool

	// The clipboard offer waiting to be read (DSK-13). A read counts only
	// once the paste keys went (armed): a clipboard manager that reads every
	// change isn't the paste.
	pending  []byte
	readOnce func()
	armed    bool

	// Dialog windows by handle.
	dialogs map[windows.HWND]*dialog

	formats       []uint32
	taskbarCreate uint32
	pid           uint32
	integrity     uint32
	uia           chan chan bool
}

var (
	instance     *winPlatform
	instanceOnce sync.Once
	wndProcPtr   = windows.NewCallback(wndProc)
)

// New is the Windows layer.
func New() (Platform, error) {
	instanceOnce.Do(func() {
		p := &winPlatform{dialogs: map[windows.HWND]*dialog{}, pid: uint32(os.Getpid())}
		for _, name := range []string{"ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"} {
			p.formats = append(p.formats, uint32(call(procRegisterClipboardFormatW, ptr(utf16Ptr(name)))))
		}
		p.taskbarCreate = uint32(call(procRegisterWindowMessageW, ptr(utf16Ptr("TaskbarCreated"))))
		p.integrity = integrityOf(windows.CurrentProcess())
		instance = p
	})
	return instance, nil
}

// do runs fn on the window thread and waits for it.
func (p *winPlatform) do(fn func()) {
	p.mu.Lock()
	running, main, tid := p.running, p.main, p.tid
	if !running || windows.GetCurrentThreadId() == tid {
		p.mu.Unlock()
		fn()
		return
	}
	done := make(chan struct{})
	p.calls = append(p.calls, func() { defer close(done); fn() })
	p.mu.Unlock()
	postMessage(main, wmAppCall, 0, 0)
	<-done
}

func (p *winPlatform) runCalls() {
	for {
		p.mu.Lock()
		if len(p.calls) == 0 {
			p.mu.Unlock()
			return
		}
		next := p.calls[0]
		p.calls = p.calls[1:]
		p.mu.Unlock()
		next()
	}
}

func registerClass(name string, background uintptr) {
	cursor := call(procLoadCursorW, 0, idcArrow)
	wc := wndClassEx{
		WndProc:    wndProcPtr,
		Instance:   moduleHandle(),
		Cursor:     windows.Handle(cursor),
		Background: windows.Handle(background),
		ClassName:  utf16Ptr(name),
	}
	wc.Size = uint32(unsafe.Sizeof(wc))
	call(procRegisterClassExW, ptr(&wc))
}

func createWindow(exStyle uint32, class, title string, style uint32, x, y, w, h int32, parent windows.HWND, id uintptr) windows.HWND {
	return windows.HWND(call(procCreateWindowExW, uintptr(exStyle), ptr(utf16Ptr(class)), ptr(utf16Ptr(title)), uintptr(style),
		uintptr(x), uintptr(y), uintptr(w), uintptr(h), uintptr(parent), id, uintptr(moduleHandle()), 0))
}

func loadIcon() windows.Handle {
	data := IconPNG(32, Blue)
	icon := call(procCreateIconFromResourceEx, ptr(&data[0]), uintptr(len(data)), 1, 0x00030000, 0, 0, 0)
	if icon == 0 {
		const idiApplication = 32512
		icon = call(procLoadIconW, 0, idiApplication)
	}
	return windows.Handle(icon)
}

func (p *winPlatform) trayIcon(message uint32) {
	nid := notifyIconData{Wnd: p.main, ID: trayID, Flags: nifMessage | nifIcon | nifTip, CallbackMessage: wmAppTray, Icon: p.icon}
	nid.Size = uint32(unsafe.Sizeof(nid))
	copyUTF16(nid.Tip[:], "Nib Helper")
	call(procShellNotifyIconW, uintptr(message), ptr(&nid))
}

// Run is the message loop.
func (p *winPlatform) Run(menu func() []MenuItem, start func()) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	_ = windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED)
	registerClass("NibHelperMain", 0)
	registerClass("NibHelperDialog", colorBtnFace+1)
	main := createWindow(wsExToolWindow, "NibHelperMain", "Nib Helper", wsPopup, 0, 0, 0, 0, 0, 0)
	if main == 0 {
		return errors.New("platform: couldn't create the helper's window")
	}
	p.mu.Lock()
	p.main, p.tid, p.menu, p.running = main, windows.GetCurrentThreadId(), menu, true
	p.icon = loadIcon()
	p.mu.Unlock()
	p.trayIcon(nimAdd)
	go p.uiaWorker()
	// start runs on this thread once the loop below is running.
	go func() { p.do(start) }()

	var m msg
	for {
		r := call(procGetMessageW, ptr(&m), 0, 0, 0)
		if r == 0 || r == ^uintptr(0) {
			break
		}
		call(procTranslateMessage, ptr(&m))
		call(procDispatchMessageW, ptr(&m))
	}
	p.mu.Lock()
	p.running = false
	calls := p.calls
	p.calls = nil
	p.mu.Unlock()
	for _, c := range calls {
		c()
	}
	return nil
}

// Quit ends Run.
func (p *winPlatform) Quit() {
	p.mu.Lock()
	main, running := p.main, p.running
	p.quitting = true
	p.mu.Unlock()
	if running {
		postMessage(main, wmClose, 0, 0)
	}
}

func wndProc(hwnd, message, wParam, lParam uintptr) uintptr {
	p := instance
	h := windows.HWND(hwnd)
	if p != nil {
		p.mu.Lock()
		d := p.dialogs[h]
		main := p.main
		p.mu.Unlock()
		if d != nil {
			if r, handled := d.handle(uint32(message), wParam, lParam); handled {
				return r
			}
		} else if h == main {
			if r, handled := p.mainMessage(uint32(message), wParam, lParam); handled {
				return r
			}
		}
	}
	return call(procDefWindowProcW, hwnd, message, wParam, lParam)
}

func (p *winPlatform) mainMessage(message uint32, wParam, lParam uintptr) (uintptr, bool) {
	switch message {
	case wmAppCall:
		p.runCalls()
		return 0, true
	case wmHotkey:
		p.mu.Lock()
		press, escape := p.onPress, p.onEscape
		p.mu.Unlock()
		if wParam == hotkeyID && press != nil {
			press()
		} else if wParam == escapeID && escape != nil {
			escape()
		}
		return 0, true
	case wmAppTray:
		if lParam == wmLButtonUp || lParam == wmRButtonUp {
			p.showTrayMenu()
		}
		return 0, true
	case wmRenderFormat:
		p.render(uint32(wParam))
		return 0, true
	case wmRenderAllFormats:
		if call(procOpenClipboard, uintptr(p.main)) != 0 {
			if windows.HWND(call(procGetClipboardOwner)) == p.main {
				p.render(cfUnicodeText)
			}
			call(procCloseClipboard)
		}
		return 0, true
	case wmDestroyClipboard:
		p.mu.Lock()
		p.pending, p.readOnce = nil, nil
		p.mu.Unlock()
		return 0, true
	case wmClose:
		p.trayIcon(nimDelete)
		call(procDestroyWindow, uintptr(p.main))
		return 0, true
	case wmDestroy:
		call(procPostQuitMessage, 0)
		return 0, true
	}
	if message == p.taskbarCreate && message != 0 {
		p.trayIcon(nimAdd) // Explorer restarted
		return 0, true
	}
	return 0, false
}

// popup shows a menu at the pointer and returns the chosen ID, 0 for none.
// A cancel of ctx closes it.
func (p *winPlatform) popup(ctx context.Context, items []string, disabled map[int]bool) int {
	menu := call(procCreatePopupMenu)
	defer call(procDestroyMenu, menu)
	for i, label := range items {
		if label == "" {
			call(procAppendMenuW, menu, mfSeparator, 0, 0)
			continue
		}
		flags := uintptr(mfString)
		if disabled[i] {
			flags |= mfGrayed
		}
		call(procAppendMenuW, menu, flags, uintptr(i+1), ptr(utf16Ptr(label)))
	}
	done := make(chan struct{})
	defer close(done)
	go func() {
		select {
		case <-ctx.Done():
			postMessage(p.main, wmCancelMode, 0, 0)
		case <-done:
		}
	}()
	// The owner must be in front, or the menu doesn't close on a click
	// elsewhere; the WM_NULL after it is the documented companion.
	call(procSetForegroundWindow, uintptr(p.main))
	pos := cursorPos()
	chosen := call(procTrackPopupMenuEx, menu, tpmReturnCmd|tpmNoNotify|tpmRightButton, uintptr(pos.X), uintptr(pos.Y), uintptr(p.main), 0)
	postMessage(p.main, wmNull, 0, 0)
	return int(chosen)
}

func (p *winPlatform) showTrayMenu() {
	p.mu.Lock()
	build := p.menu
	p.mu.Unlock()
	if build == nil {
		return
	}
	items := build()
	labels := make([]string, len(items))
	disabled := map[int]bool{}
	for i, item := range items {
		if item.Separator {
			continue
		}
		labels[i] = strings.ReplaceAll(item.Label, "&", "&&")
		disabled[i] = item.Disabled || item.Action == nil
	}
	if chosen := p.popup(context.Background(), labels, disabled); chosen > 0 && items[chosen-1].Action != nil {
		go items[chosen-1].Action()
	}
}

// --- hotkeys (DSK-02) ---

func (p *winPlatform) RegisterHotkey(h hotkey.Hotkey, onPress func()) error {
	var err error
	p.do(func() {
		call(procUnregisterHotKey, uintptr(p.main), hotkeyID)
		mods, vk := h.Windows()
		r, _, e := procRegisterHotKey.Call(uintptr(p.main), hotkeyID, uintptr(mods), uintptr(vk))
		if r == 0 {
			if errno, ok := e.(syscall.Errno); ok && errno == errHotkeyRegistered {
				err = ErrHotkeyTaken
			} else {
				err = fmt.Errorf("platform: RegisterHotKey: %w", e)
			}
			return
		}
		p.mu.Lock()
		p.onPress = onPress
		p.mu.Unlock()
	})
	return err
}

func (p *winPlatform) UnregisterHotkey() {
	p.do(func() {
		call(procUnregisterHotKey, uintptr(p.main), hotkeyID)
		p.mu.Lock()
		p.onPress = nil
		p.mu.Unlock()
	})
}

// --- flow.System ---

// integrityOf is a process token's integrity level (its RID).
func integrityOf(process windows.Handle) uint32 {
	var token windows.Token
	if windows.OpenProcessToken(process, windows.TOKEN_QUERY, &token) != nil {
		return 0
	}
	defer token.Close()
	var n uint32
	_ = windows.GetTokenInformation(token, windows.TokenIntegrityLevel, nil, 0, &n)
	if n == 0 {
		return 0
	}
	buf := make([]byte, n)
	if windows.GetTokenInformation(token, windows.TokenIntegrityLevel, &buf[0], n, &n) != nil {
		return 0
	}
	label := (*windows.Tokenmandatorylabel)(unsafe.Pointer(&buf[0]))
	sid := label.Label.Sid
	if sid == nil || sid.SubAuthorityCount() == 0 {
		return 0
	}
	return sid.SubAuthority(uint32(sid.SubAuthorityCount()) - 1)
}

// elevated: the app runs at a higher integrity level than the helper, so
// Windows (UIPI) drops the helper's keys without an error (DSK-37).
func (p *winPlatform) elevated(pid uint32) bool {
	process, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return errors.Is(err, windows.ERROR_ACCESS_DENIED)
	}
	defer windows.CloseHandle(process)
	var token windows.Token
	if err := windows.OpenProcessToken(process, windows.TOKEN_QUERY, &token); err != nil {
		// An administrator's process doesn't let a normal one read its token.
		return errors.Is(err, windows.ERROR_ACCESS_DENIED) && p.integrity < mandatoryHighRID
	}
	token.Close()
	return integrityOf(process) > p.integrity
}

// passwordEdit: a Win32 edit control with ES_PASSWORD has focus (DSK-36).
func passwordEdit(focus windows.HWND) bool {
	if focus == 0 {
		return false
	}
	var name [256]uint16
	n, _ := windows.GetClassName(focus, &name[0], int32(len(name)))
	if n == 0 || !strings.Contains(strings.ToLower(windows.UTF16ToString(name[:n])), "edit") {
		return false
	}
	return getWindowLongPtr(focus, gwlStyle)&esPassword != 0
}

// comObject is a COM interface pointer: a pointer to its vtable.
type comObject struct{ vtbl *[64]uintptr }

func (o *comObject) call(index int, args ...uintptr) uintptr {
	r, _, _ := syscall.SyscallN(o.vtbl[index], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	return r
}

func (o *comObject) release() { o.call(2) }

var (
	clsidCUIAutomation = windows.GUID{Data1: 0xff48dba4, Data2: 0x60ef, Data3: 0x4201, Data4: [8]byte{0xaa, 0x87, 0x54, 0x10, 0x3e, 0xef, 0x59, 0x4e}}
	iidIUIAutomation   = windows.GUID{Data1: 0x30cbe57d, Data2: 0xd9d0, Data3: 0x452a, Data4: [8]byte{0xab, 0x13, 0x7a, 0xc5, 0xac, 0x48, 0x25, 0xee}}
)

// uiaWorker asks UI Automation whether the focused element is a password
// field, for toolkits that aren't Win32 edits (DSK-36). IUIAutomation's
// GetFocusedElement is vtable slot 8 and IUIAutomationElement's
// get_CurrentIsPassword slot 35 (UIAutomationClient.h).
func (p *winPlatform) uiaWorker() {
	runtime.LockOSThread()
	requests := make(chan chan bool)
	p.mu.Lock()
	p.uia = requests
	p.mu.Unlock()
	const coinitMultithreaded = 0
	call(procCoInitializeExOle, 0, coinitMultithreaded)
	var automation *comObject
	const clsctxInprocServer = 1
	hr := call(procCoCreateInstance, ptr(&clsidCUIAutomation), 0, clsctxInprocServer, ptr(&iidIUIAutomation), uintptr(unsafe.Pointer(&automation)))
	for reply := range requests {
		password := false
		if hr == 0 && automation != nil {
			var element *comObject
			if automation.call(8, uintptr(unsafe.Pointer(&element))) == 0 && element != nil {
				var isPassword int32
				if element.call(35, ptr(&isPassword)) == 0 {
					password = isPassword != 0
				}
				element.release()
			}
		}
		reply <- password
	}
}

func (p *winPlatform) uiaPassword() bool {
	p.mu.Lock()
	requests := p.uia
	p.mu.Unlock()
	if requests == nil {
		return false
	}
	reply := make(chan bool, 1)
	select {
	case requests <- reply:
	case <-time.After(300 * time.Millisecond):
		return false
	}
	select {
	case password := <-reply:
		return password
	case <-time.After(time.Second):
		// A slow app: the copy still can't read a password box's text,
		// since Windows' own password fields don't copy.
		return false
	}
}

func (p *winPlatform) Foreground() flow.Foreground {
	hwnd := windows.GetForegroundWindow()
	if hwnd == 0 {
		return flow.Foreground{}
	}
	var pid uint32
	tid, _ := windows.GetWindowThreadProcessId(hwnd, &pid)
	fg := flow.Foreground{Window: flow.Window(hwnd)}
	if pid == p.pid {
		fg.Self = true
		return fg
	}
	info := windows.GUIThreadInfo{}
	info.Size = uint32(unsafe.Sizeof(info))
	if windows.GetGUIThreadInfo(tid, &info) == nil {
		fg.Password = passwordEdit(info.Focus)
	}
	fg.Elevated = p.elevated(pid)
	if !fg.Password && !fg.Elevated {
		fg.Password = p.uiaPassword()
	}
	return fg
}

func (p *winPlatform) Accessibility() bool        { return true }
func (p *winPlatform) OpenAccessibilitySettings() {}

func (p *winPlatform) ModifiersHeld() bool {
	for _, vk := range []uintptr{vkShift, vkControl, vkMenu, vkLWin, vkRWin} {
		if call(procGetAsyncKeyState, vk)&0x8000 != 0 {
			return true
		}
	}
	return false
}

func keyInput(vk uint16, up bool) input {
	in := input{Type: inputKeyboard}
	in.Ki.Vk = vk
	in.Ki.Scan = uint16(call(procMapVirtualKeyW, uintptr(vk), 0))
	if up {
		in.Ki.Flags = keyeventfKeyUp
	}
	return in
}

func sendChord(key string) error {
	vk, _ := hotkey.KeyCode(key, "windows")
	inputs := []input{keyInput(vkControl, false), keyInput(uint16(vk), false), keyInput(uint16(vk), true), keyInput(vkControl, true)}
	sent := call(procSendInput, uintptr(len(inputs)), ptr(&inputs[0]), unsafe.Sizeof(inputs[0]))
	if int(sent) != len(inputs) {
		return errors.New("platform: SendInput was blocked")
	}
	return nil
}

func (p *winPlatform) SendCopy() error { return sendChord("C") }

func (p *winPlatform) SendPaste() error {
	p.arm()
	return sendChord("V")
}

// arm: from now on a read of the offer is the paste.
func (p *winPlatform) arm() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.armed = true
}

func (p *winPlatform) Activate(w flow.Window) bool {
	hwnd := windows.HWND(w)
	if !windows.IsWindow(hwnd) {
		return false
	}
	if call(procIsIconic, uintptr(hwnd)) != 0 {
		call(procShowWindow, uintptr(hwnd), swRestore)
	}
	call(procSetForegroundWindow, uintptr(hwnd))
	deadline := time.Now().Add(500 * time.Millisecond)
	for windows.GetForegroundWindow() != hwnd && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	return windows.IsWindow(hwnd)
}

// --- flow.Clipboard (DSK-08, DSK-10, DSK-11, DSK-13) ---

type clipFormat struct {
	format uint32
	data   []byte
}

// GDI handles and private formats can't be copied as bytes; Windows makes
// CF_BITMAP from CF_DIB again, and the others are rare.
func savable(format uint32) bool {
	switch format {
	case 2, 3, 9, 14, 0x80, 0x82, 0x83, 0x8E: // BITMAP, METAFILEPICT, PALETTE, ENHMETAFILE, OWNERDISPLAY, DSP*
		return false
	}
	return !(format >= 0x200 && format <= 0x3FF) // PRIVATE and GDIOBJ ranges
}

func (p *winPlatform) open() bool { return call(procOpenClipboard, uintptr(p.main)) != 0 }

// mark puts the formats that keep the helper's writes out of clipboard
// history, the cloud clipboard and clipboard monitors (DSK-11).
func (p *winPlatform) mark() {
	zero := []byte{0, 0, 0, 0}
	for _, f := range p.formats {
		if f == 0 {
			continue
		}
		if h := newGlobal(zero); h != 0 {
			if call(procSetClipboardData, uintptr(f), h) == 0 {
				call(procGlobalFree, h)
			}
		}
	}
}

func (p *winPlatform) Save() (flow.Snapshot, error) {
	var saved []clipFormat
	busy := false
	p.do(func() {
		if !p.open() {
			busy = true
			return
		}
		defer call(procCloseClipboard)
		for f := uint32(call(procEnumClipboardFormats, 0)); f != 0; f = uint32(call(procEnumClipboardFormats, uintptr(f))) {
			if !savable(f) {
				continue
			}
			if h := call(procGetClipboardData, uintptr(f)); h != 0 {
				if data := globalBytes(h); data != nil {
					saved = append(saved, clipFormat{f, data})
				}
			}
		}
	})
	if busy {
		return nil, flow.ErrBusy
	}
	return saved, nil
}

func (p *winPlatform) Restore(s flow.Snapshot) error {
	saved, _ := s.([]clipFormat)
	busy := false
	p.do(func() {
		if !p.open() {
			busy = true
			return
		}
		defer call(procCloseClipboard)
		call(procEmptyClipboard)
		for _, c := range saved {
			if h := newGlobal(c.data); h != 0 && call(procSetClipboardData, uintptr(c.format), h) == 0 {
				call(procGlobalFree, h)
			}
		}
		if len(saved) > 0 {
			p.mark()
		}
	})
	if busy {
		return flow.ErrBusy
	}
	return nil
}

func (p *winPlatform) Seq() uint64 { return uint64(call(procGetClipboardSequenceNumber)) }

func (p *winPlatform) Text() (string, error) {
	text, busy := "", false
	p.do(func() {
		if !p.open() {
			busy = true
			return
		}
		defer call(procCloseClipboard)
		if h := call(procGetClipboardData, cfUnicodeText); h != 0 {
			data := globalBytes(h)
			units := unsafe.Slice((*uint16)(unsafe.Pointer(unsafe.SliceData(data))), len(data)/2)
			text = windows.UTF16ToString(units)
		}
	})
	if busy {
		return "", flow.ErrBusy
	}
	return text, nil
}

// unicodeText is text as CF_UNICODETEXT: \r\n line ends, ending in NUL.
func unicodeText(text string) []byte {
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\n", "\r\n")
	units := append(utf16.Encode([]rune(text)), 0)
	return unsafe.Slice((*byte)(unsafe.Pointer(&units[0])), len(units)*2)
}

func (p *winPlatform) render(format uint32) {
	p.mu.Lock()
	data, read, armed := p.pending, p.readOnce, p.armed
	p.mu.Unlock()
	if !armed {
		read = nil
	}
	if format != cfUnicodeText || data == nil {
		return
	}
	if h := newGlobal(data); h != 0 && call(procSetClipboardData, cfUnicodeText, h) == 0 {
		call(procGlobalFree, h)
	}
	// Who asked? Another program's read is the paste (DSK-13).
	opener := windows.HWND(call(procGetOpenClipboardWindow))
	var pid uint32
	if opener != 0 {
		_, _ = windows.GetWindowThreadProcessId(opener, &pid)
	}
	if pid != p.pid && read != nil {
		read()
	}
}

// Offer puts the rewrite on the clipboard with delayed rendering, so the
// helper knows when an app reads it.
func (p *winPlatform) Offer(text string) (<-chan struct{}, error) {
	read := make(chan struct{})
	busy := false
	p.do(func() {
		if !p.open() {
			busy = true
			return
		}
		defer call(procCloseClipboard)
		call(procEmptyClipboard) // the old owner's WM_DESTROYCLIPBOARD comes first
		var once sync.Once
		p.mu.Lock()
		p.pending = unicodeText(text)
		p.readOnce = func() { once.Do(func() { close(read) }) }
		p.armed = false
		p.mu.Unlock()
		call(procSetClipboardData, cfUnicodeText, 0)
		p.mark()
	})
	if busy {
		return nil, flow.ErrBusy
	}
	return read, nil
}

func (p *winPlatform) Put(text string) error {
	busy := false
	p.do(func() {
		if !p.open() {
			busy = true
			return
		}
		defer call(procCloseClipboard)
		call(procEmptyClipboard)
		if h := newGlobal(unicodeText(text)); h != 0 && call(procSetClipboardData, cfUnicodeText, h) == 0 {
			call(procGlobalFree, h)
		}
		p.mark()
	})
	if busy {
		return flow.ErrBusy
	}
	return nil
}

// --- flow.UI ---

func (p *winPlatform) ChooseMode(ctx context.Context, modes []protocol.Mode) string {
	labels := make([]string, len(modes))
	for i, m := range modes {
		labels[i] = fmt.Sprintf("&%d   %s", (i+1)%10, strings.ReplaceAll(m.Label, "&", "&&"))
	}
	chosen := 0
	p.do(func() { chosen = p.popup(ctx, labels, nil) })
	if chosen < 1 || chosen > len(modes) || ctx.Err() != nil {
		return ""
	}
	return modes[chosen-1].ID
}

func (p *winPlatform) Ask(ctx context.Context, title, label, initial string) (string, bool) {
	var text string
	result := -1
	p.do(func() { result, text = p.runDialog(ctx, title, label, true, initial, []string{"OK", "Cancel"}) })
	return text, result == 0
}

func (p *winPlatform) Choose(ctx context.Context, title, text string, buttons []string) int {
	result := -1
	p.do(func() { result, _ = p.runDialog(ctx, title, text, false, "", buttons) })
	return result
}

func (p *winPlatform) Notify(title, text string) {
	p.do(func() {
		nid := notifyIconData{Wnd: p.main, ID: trayID, Flags: nifInfo, InfoFlags: niifInfo | niifNoSound}
		nid.Size = uint32(unsafe.Sizeof(nid))
		copyUTF16(nid.InfoTitle[:], title)
		copyUTF16(nid.Info[:], text)
		call(procShellNotifyIconW, nimModify, ptr(&nid))
	})
}

// Progress is a small window at the bottom right with Cancel; Esc cancels
// too while it shows (DSK-04).
func (p *winPlatform) Progress(text string, cancel func()) flow.Progress {
	w := &progressWindow{p: p}
	p.do(func() {
		w.d = p.newDialog("Nib", text, false, "", []string{"Cancel"}, true)
		w.d.onButton = func(int) { cancel() }
		p.mu.Lock()
		p.onEscape = cancel
		p.mu.Unlock()
		mods, vk := hotkey.Hotkey{Key: "Esc"}.Windows()
		call(procRegisterHotKey, uintptr(p.main), escapeID, uintptr(mods), uintptr(vk))
	})
	return w
}

type progressWindow struct {
	p    *winPlatform
	d    *dialog
	once sync.Once
}

func (w *progressWindow) Update(text string) {
	w.p.do(func() { call(procSetWindowTextW, uintptr(w.d.label), ptr(utf16Ptr(text))) })
}

func (w *progressWindow) Close() {
	w.once.Do(func() {
		w.p.do(func() {
			call(procUnregisterHotKey, uintptr(w.p.main), escapeID)
			w.p.mu.Lock()
			w.p.onEscape = nil
			w.p.mu.Unlock()
			w.d.destroy()
		})
	})
}
