//go:build windows

package platform

import (
	"context"

	"golang.org/x/sys/windows"
)

// dialog is the helper's own small window: a message, an optional line to
// type in, and buttons (Choose, Ask), or the progress window.
type dialog struct {
	p        *winPlatform
	hwnd     windows.HWND
	label    windows.HWND
	edit     windows.HWND
	result   int
	text     string
	done     bool
	onButton func(int)
}

const buttonBase = 100

// textHeight is how tall text is when wrapped to width.
func textHeight(text string, width int32, font uintptr) int32 {
	dc := call(procGetDC, 0)
	defer call(procReleaseDC, 0, dc)
	old := call(procSelectObject, dc, font)
	defer call(procSelectObject, dc, old)
	r := windows.Rect{Right: width}
	u, _ := windows.UTF16FromString(text)
	call(procDrawTextW, dc, ptr(&u[0]), uintptr(len(u)-1), ptr(&r), dtCalcRect|dtWordBreak|dtNoPrefix)
	if r.Bottom < 16 {
		return 16
	}
	return r.Bottom
}

func (p *winPlatform) newDialog(title, text string, withEdit bool, initial string, buttons []string, progress bool) *dialog {
	const margin, width, buttonW, buttonH, gap = 16, 380, 96, 28, 8
	font := call(procGetStockObject, defaultGUIFont)
	clientW := int32(width)
	if progress {
		clientW = 300
	}
	textH := textHeight(text, clientW-2*margin, font)
	if progress {
		textH = 32
	}
	y := int32(margin) + textH + 12
	editY := y
	if withEdit {
		y += 24 + 12
	}
	buttonY := y
	clientH := buttonY + buttonH + margin

	exStyle := uint32(wsExTopmost | wsExDlgModalFrame | wsExControlParent)
	style := uint32(wsPopup | wsCaption | wsSysMenu)
	if progress {
		exStyle = wsExTopmost | wsExToolWindow | wsExNoActivate | wsExControlParent
		style = wsPopup | wsCaption
	}
	frame := windows.Rect{Right: clientW, Bottom: clientH}
	call(procAdjustWindowRectEx, ptr(&frame), uintptr(style), 0, uintptr(exStyle))
	w, h := frame.Right-frame.Left, frame.Bottom-frame.Top
	area := workArea()
	x, top := area.Left+(area.Right-area.Left-w)/2, area.Top+(area.Bottom-area.Top-h)/3
	if progress {
		x, top = area.Right-w-margin, area.Bottom-h-margin
	}

	d := &dialog{p: p, result: -1}
	d.hwnd = createWindow(exStyle, "NibHelperDialog", title, style, x, top, w, h, 0, 0)
	if d.hwnd == 0 {
		d.done = true
		return d
	}
	p.mu.Lock()
	p.dialogs[d.hwnd] = d
	p.mu.Unlock()

	child := func(class, text string, style uint32, exStyle uint32, x, y, w, h int32, id uintptr) windows.HWND {
		c := createWindow(exStyle, class, text, wsChild|wsVisible|style, x, y, w, h, d.hwnd, id)
		sendMessage(c, wmSetFont, font, 1)
		return c
	}
	d.label = child("STATIC", text, ssNoPrefix, 0, margin, margin, clientW-2*margin, textH, 0)
	if withEdit {
		d.edit = child("EDIT", initial, wsTabStop|esAutoHScroll, wsExClientEdge, margin, editY, clientW-2*margin, 24, 0)
	}
	for i := len(buttons) - 1; i >= 0; i-- {
		bx := clientW - margin - int32(len(buttons)-i)*(buttonW+gap) + gap
		bstyle := uint32(wsTabStop)
		if i == 0 && !progress {
			bstyle |= bsDefPushButton
		}
		if i == 0 {
			bstyle |= wsGroup
		}
		child("BUTTON", buttons[i], bstyle, 0, bx, buttonY, buttonW, buttonH, uintptr(buttonBase+i))
	}
	if progress {
		call(procShowWindow, uintptr(d.hwnd), swShowNoActivate)
		call(procSetWindowPos, uintptr(d.hwnd), hwndTopmost, 0, 0, 0, 0, swpNoMove|swpNoSize|swpNoActivate)
		return d
	}
	call(procShowWindow, uintptr(d.hwnd), swShow)
	call(procSetForegroundWindow, uintptr(d.hwnd))
	if d.edit != 0 {
		call(procSetFocus, uintptr(d.edit))
		sendMessage(d.edit, 0x00B1, 0, ^uintptr(0)) // EM_SETSEL: all of it
	}
	return d
}

// runDialog shows a dialog until a button, Enter, Esc, the close box or a
// cancel of ctx ends it; -1 is a cancel.
func (p *winPlatform) runDialog(ctx context.Context, title, text string, withEdit bool, initial string, buttons []string) (int, string) {
	d := p.newDialog(title, text, withEdit, initial, buttons, false)
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		select {
		case <-ctx.Done():
			postMessage(d.hwnd, wmClose, 0, 0)
		case <-stop:
		}
	}()
	var m msg
	for !d.done {
		r := call(procGetMessageW, ptr(&m), 0, 0, 0)
		if r == 0 || r == ^uintptr(0) {
			call(procPostQuitMessage, m.WParam) // let Run's loop end too
			d.finish(-1)
			break
		}
		if call(procIsDialogMessageW, uintptr(d.hwnd), ptr(&m)) != 0 {
			continue
		}
		call(procTranslateMessage, ptr(&m))
		call(procDispatchMessageW, ptr(&m))
	}
	return d.result, d.text
}

func (d *dialog) handle(message uint32, wParam, lParam uintptr) (uintptr, bool) {
	switch message {
	case wmCommand:
		id := int(wParam & 0xFFFF)
		switch {
		case id == idOK:
			d.press(0)
		case id == idCancel:
			d.press(-1)
		case id >= buttonBase:
			d.press(id - buttonBase)
		}
		return 0, true
	case wmClose:
		d.press(-1)
		return 0, true
	}
	return 0, false
}

func (d *dialog) press(i int) {
	if d.onButton != nil {
		d.onButton(i) // the progress window: Cancel, or its close
		return
	}
	d.finish(i)
}

func (d *dialog) finish(i int) {
	if d.done {
		return
	}
	if d.edit != 0 {
		d.text = windowText(d.edit)
	}
	d.result, d.done = i, true
	d.destroy()
}

func (d *dialog) destroy() {
	if d.hwnd == 0 {
		return
	}
	hwnd := d.hwnd
	d.hwnd = 0
	d.p.mu.Lock()
	delete(d.p.dialogs, hwnd)
	d.p.mu.Unlock()
	call(procDestroyWindow, uintptr(hwnd))
}
