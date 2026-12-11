//go:build windows

package platform

// The Win32 calls the Windows layer makes that golang.org/x/sys/windows
// doesn't wrap, with their structures and constants (winuser.h, shellapi.h,
// winbase.h; MicrosoftDocs/sdk-api). Every structure keeps the C layout on
// 64-bit Windows (amd64 and arm64), the only builds the release makes.

import (
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	user32   = windows.NewLazySystemDLL("user32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")
	gdi32    = windows.NewLazySystemDLL("gdi32.dll")
	shell32  = windows.NewLazySystemDLL("shell32.dll")
	ole32    = windows.NewLazySystemDLL("ole32.dll")

	procRegisterClassExW           = user32.NewProc("RegisterClassExW")
	procCreateWindowExW            = user32.NewProc("CreateWindowExW")
	procDefWindowProcW             = user32.NewProc("DefWindowProcW")
	procDestroyWindow              = user32.NewProc("DestroyWindow")
	procGetMessageW                = user32.NewProc("GetMessageW")
	procTranslateMessage           = user32.NewProc("TranslateMessage")
	procDispatchMessageW           = user32.NewProc("DispatchMessageW")
	procPostMessageW               = user32.NewProc("PostMessageW")
	procSendMessageW               = user32.NewProc("SendMessageW")
	procPostQuitMessage            = user32.NewProc("PostQuitMessage")
	procIsDialogMessageW           = user32.NewProc("IsDialogMessageW")
	procShowWindow                 = user32.NewProc("ShowWindow")
	procSetForegroundWindow        = user32.NewProc("SetForegroundWindow")
	procIsIconic                   = user32.NewProc("IsIconic")
	procSetWindowPos               = user32.NewProc("SetWindowPos")
	procGetCursorPos               = user32.NewProc("GetCursorPos")
	procCreatePopupMenu            = user32.NewProc("CreatePopupMenu")
	procAppendMenuW                = user32.NewProc("AppendMenuW")
	procTrackPopupMenuEx           = user32.NewProc("TrackPopupMenuEx")
	procDestroyMenu                = user32.NewProc("DestroyMenu")
	procRegisterHotKey             = user32.NewProc("RegisterHotKey")
	procUnregisterHotKey           = user32.NewProc("UnregisterHotKey")
	procSendInput                  = user32.NewProc("SendInput")
	procMapVirtualKeyW             = user32.NewProc("MapVirtualKeyW")
	procGetAsyncKeyState           = user32.NewProc("GetAsyncKeyState")
	procOpenClipboard              = user32.NewProc("OpenClipboard")
	procCloseClipboard             = user32.NewProc("CloseClipboard")
	procEmptyClipboard             = user32.NewProc("EmptyClipboard")
	procEnumClipboardFormats       = user32.NewProc("EnumClipboardFormats")
	procGetClipboardData           = user32.NewProc("GetClipboardData")
	procSetClipboardData           = user32.NewProc("SetClipboardData")
	procGetClipboardSequenceNumber = user32.NewProc("GetClipboardSequenceNumber")
	procRegisterClipboardFormatW   = user32.NewProc("RegisterClipboardFormatW")
	procGetOpenClipboardWindow     = user32.NewProc("GetOpenClipboardWindow")
	procGetClipboardOwner          = user32.NewProc("GetClipboardOwner")
	procRegisterWindowMessageW     = user32.NewProc("RegisterWindowMessageW")
	procGetWindowLongPtrW          = user32.NewProc("GetWindowLongPtrW")
	procSystemParametersInfoW      = user32.NewProc("SystemParametersInfoW")
	procGetWindowTextW             = user32.NewProc("GetWindowTextW")
	procGetWindowTextLengthW       = user32.NewProc("GetWindowTextLengthW")
	procSetWindowTextW             = user32.NewProc("SetWindowTextW")
	procCreateIconFromResourceEx   = user32.NewProc("CreateIconFromResourceEx")
	procLoadCursorW                = user32.NewProc("LoadCursorW")
	procLoadIconW                  = user32.NewProc("LoadIconW")
	procIsClipboardFormatAvailable = user32.NewProc("IsClipboardFormatAvailable")
	procSetFocus                   = user32.NewProc("SetFocus")
	procGetDC                      = user32.NewProc("GetDC")
	procReleaseDC                  = user32.NewProc("ReleaseDC")
	procDrawTextW                  = user32.NewProc("DrawTextW")
	procAdjustWindowRectEx         = user32.NewProc("AdjustWindowRectEx")

	procGlobalAlloc       = kernel32.NewProc("GlobalAlloc")
	procGlobalFree        = kernel32.NewProc("GlobalFree")
	procGlobalLock        = kernel32.NewProc("GlobalLock")
	procGlobalUnlock      = kernel32.NewProc("GlobalUnlock")
	procGlobalSize        = kernel32.NewProc("GlobalSize")
	procGetModuleHandleW  = kernel32.NewProc("GetModuleHandleW")
	procGetStockObject    = gdi32.NewProc("GetStockObject")
	procSelectObject      = gdi32.NewProc("SelectObject")
	procShellNotifyIconW  = shell32.NewProc("Shell_NotifyIconW")
	procCoCreateInstance  = ole32.NewProc("CoCreateInstance")
	procCoUninitialize    = ole32.NewProc("CoUninitialize")
	procCoInitializeExOle = ole32.NewProc("CoInitializeEx")
)

const (
	wmNull              = 0x0000
	wmDestroy           = 0x0002
	wmClose             = 0x0010
	wmCancelMode        = 0x001F
	wmSetFont           = 0x0030
	wmCommand           = 0x0111
	wmHotkey            = 0x0312
	wmRenderFormat      = 0x0305
	wmRenderAllFormats  = 0x0306
	wmDestroyClipboard  = 0x0307
	wmLButtonUp         = 0x0202
	wmRButtonUp         = 0x0205
	wmApp               = 0x8000
	wmAppCall           = wmApp + 1
	wmAppTray           = wmApp + 2
	wsPopup             = 0x80000000
	wsChild             = 0x40000000
	wsVisible           = 0x10000000
	wsCaption           = 0x00C00000
	wsBorder            = 0x00800000
	wsSysMenu           = 0x00080000
	wsTabStop           = 0x00010000
	wsGroup             = 0x00020000
	wsExTopmost         = 0x00000008
	wsExToolWindow      = 0x00000080
	wsExNoActivate      = 0x08000000
	wsExControlParent   = 0x00010000
	wsExClientEdge      = 0x00000200
	wsExDlgModalFrame   = 0x00000001
	esAutoHScroll       = 0x0080
	esPassword          = 0x0020
	bsDefPushButton     = 0x0001
	ssNoPrefix          = 0x0080
	swShow              = 5
	swShowNoActivate    = 4
	swRestore           = 9
	swpNoSize           = 0x0001
	swpNoMove           = 0x0002
	swpNoActivate       = 0x0010
	mfString            = 0x0000
	mfGrayed            = 0x0001
	mfSeparator         = 0x0800
	tpmReturnCmd        = 0x0100
	tpmNoNotify         = 0x0080
	tpmRightButton      = 0x0002
	inputKeyboard       = 1
	keyeventfKeyUp      = 0x0002
	vkShift             = 0x10
	vkControl           = 0x11
	vkMenu              = 0x12
	vkLWin              = 0x5B
	vkRWin              = 0x5C
	vkEscape            = 0x1B
	gmemMoveable        = 0x0002
	cfUnicodeText       = 13
	nimAdd              = 0
	nimModify           = 1
	nimDelete           = 2
	nifMessage          = 0x01
	nifIcon             = 0x02
	nifTip              = 0x04
	nifInfo             = 0x10
	niifInfo            = 0x01
	niifNoSound         = 0x10
	spiGetWorkArea      = 0x0030
	defaultGUIFont      = 17
	idOK                = 1
	idCancel            = 2
	gwlStyle            = -16
	idcArrow            = 32512
	colorBtnFace        = 15
	dtCalcRect          = 0x0400
	dtWordBreak         = 0x0010
	dtNoPrefix          = 0x0800
	errHotkeyRegistered = 1409
)

// hwndTopmost is HWND_TOPMOST, (HWND)-1.
var hwndTopmost = ^uintptr(0)

type point struct{ X, Y int32 }

type msg struct {
	Hwnd    windows.HWND
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      point
	Private uint32
}

type wndClassEx struct {
	Size       uint32
	Style      uint32
	WndProc    uintptr
	ClsExtra   int32
	WndExtra   int32
	Instance   windows.Handle
	Icon       windows.Handle
	Cursor     windows.Handle
	Background windows.Handle
	MenuName   *uint16
	ClassName  *uint16
	IconSm     windows.Handle
}

// keybdInput is KEYBDINPUT; input is INPUT, padded to its union's largest
// member (MOUSEINPUT).
type keybdInput struct {
	Vk        uint16
	Scan      uint16
	Flags     uint32
	Time      uint32
	ExtraInfo uintptr
}

type input struct {
	Type uint32
	Ki   keybdInput
	_    [8]byte
}

type notifyIconData struct {
	Size            uint32
	Wnd             windows.HWND
	ID              uint32
	Flags           uint32
	CallbackMessage uint32
	Icon            windows.Handle
	Tip             [128]uint16
	State           uint32
	StateMask       uint32
	Info            [256]uint16
	Version         uint32
	InfoTitle       [64]uint16
	InfoFlags       uint32
	GUIDItem        windows.GUID
	BalloonIcon     windows.Handle
}

func call(p *windows.LazyProc, args ...uintptr) uintptr {
	r, _, _ := p.Call(args...)
	return r
}

func callErr(p *windows.LazyProc, args ...uintptr) (uintptr, error) {
	r, _, err := p.Call(args...)
	if r == 0 {
		if errno, ok := err.(syscall.Errno); ok && errno != 0 {
			return 0, errno
		}
		return 0, syscall.EINVAL
	}
	return r, nil
}

func utf16Ptr(s string) *uint16 {
	p, _ := windows.UTF16PtrFromString(s)
	return p
}

func ptr[T any](v *T) uintptr { return uintptr(unsafe.Pointer(v)) }

func copyUTF16(dst []uint16, s string) {
	u, _ := windows.UTF16FromString(s)
	if len(u) > len(dst) {
		u = u[:len(dst)]
		u[len(u)-1] = 0
	}
	copy(dst, u)
}

func postMessage(hwnd windows.HWND, message uint32, w, l uintptr) {
	call(procPostMessageW, uintptr(hwnd), uintptr(message), w, l)
}

func sendMessage(hwnd windows.HWND, message uint32, w, l uintptr) uintptr {
	return call(procSendMessageW, uintptr(hwnd), uintptr(message), w, l)
}

func moduleHandle() windows.Handle { return windows.Handle(call(procGetModuleHandleW, 0)) }

// memory is an address Windows gave (GlobalLock's), as a pointer. Windows'
// memory isn't the Go heap, so the collector leaves it alone.
func memory(address uintptr) unsafe.Pointer { return *(*unsafe.Pointer)(unsafe.Pointer(&address)) }

// globalBytes copies an HGLOBAL's bytes.
func globalBytes(h uintptr) []byte {
	size := call(procGlobalSize, h)
	if size == 0 {
		return nil
	}
	p := call(procGlobalLock, h)
	if p == 0 {
		return nil
	}
	defer call(procGlobalUnlock, h)
	return append([]byte(nil), unsafe.Slice((*byte)(memory(p)), size)...)
}

// newGlobal makes an HGLOBAL holding data.
func newGlobal(data []byte) uintptr {
	n := len(data)
	if n == 0 {
		n = 1
	}
	h := call(procGlobalAlloc, gmemMoveable, uintptr(n))
	if h == 0 {
		return 0
	}
	p := call(procGlobalLock, h)
	if p == 0 {
		call(procGlobalFree, h)
		return 0
	}
	copy(unsafe.Slice((*byte)(memory(p)), n), data)
	call(procGlobalUnlock, h)
	return h
}

// windowText reads a control's text.
func windowText(hwnd windows.HWND) string {
	n := call(procGetWindowTextLengthW, uintptr(hwnd))
	buf := make([]uint16, n+1)
	call(procGetWindowTextW, uintptr(hwnd), ptr(&buf[0]), n+1)
	return windows.UTF16ToString(buf)
}

func getWindowLongPtr(hwnd windows.HWND, index int32) uintptr {
	return call(procGetWindowLongPtrW, uintptr(hwnd), uintptr(index))
}

func cursorPos() point {
	var p point
	call(procGetCursorPos, ptr(&p))
	return p
}

func workArea() windows.Rect {
	var r windows.Rect
	call(procSystemParametersInfoW, spiGetWorkArea, 0, ptr(&r), 0)
	return r
}
