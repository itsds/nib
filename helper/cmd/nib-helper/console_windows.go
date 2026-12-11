//go:build windows

package main

import (
	"os"

	"golang.org/x/sys/windows"
)

// attachConsole: the helper is a GUI program (no console window at login),
// so the command line attaches to the console it was started from.
func attachConsole() {
	kernel32 := windows.NewLazySystemDLL("kernel32.dll")
	const attachParentProcess = ^uintptr(0) // (DWORD)-1
	if r, _, _ := kernel32.NewProc("AttachConsole").Call(attachParentProcess); r == 0 {
		return
	}
	for _, f := range []struct {
		name string
		file **os.File
		mode int
	}{{"CONOUT$", &os.Stdout, os.O_WRONLY}, {"CONOUT$", &os.Stderr, os.O_WRONLY}, {"CONIN$", &os.Stdin, os.O_RDONLY}} {
		if h, err := os.OpenFile(f.name, f.mode, 0); err == nil {
			*f.file = h
		}
	}
}
