//go:build windows

package main

import (
	"os"

	"golang.org/x/sys/windows"
)

// attachConsole: the helper is a GUI program (no console window at login),
// so the command line attaches to the console it was started from. Output
// already sent elsewhere (a pipe, a file: `nib-helper status > out.txt`)
// stays there.
func attachConsole() {
	kernel32 := windows.NewLazySystemDLL("kernel32.dll")
	const attachParentProcess = ^uintptr(0) // (DWORD)-1
	if r, _, _ := kernel32.NewProc("AttachConsole").Call(attachParentProcess); r == 0 {
		return
	}
	for _, f := range []struct {
		std  uint32
		name string
		file **os.File
		mode int
	}{
		{windows.STD_OUTPUT_HANDLE, "CONOUT$", &os.Stdout, os.O_WRONLY},
		{windows.STD_ERROR_HANDLE, "CONOUT$", &os.Stderr, os.O_WRONLY},
		{windows.STD_INPUT_HANDLE, "CONIN$", &os.Stdin, os.O_RDONLY},
	} {
		if redirected(f.std) {
			continue
		}
		if h, err := os.OpenFile(f.name, f.mode, 0); err == nil {
			*f.file = h
		}
	}
}

// redirected: the parent gave this handle a pipe or a file.
func redirected(std uint32) bool {
	h, err := windows.GetStdHandle(std)
	if err != nil || h == 0 || h == windows.InvalidHandle {
		return false
	}
	kind, err := windows.GetFileType(h)
	return err == nil && (kind == windows.FILE_TYPE_PIPE || kind == windows.FILE_TYPE_DISK)
}
