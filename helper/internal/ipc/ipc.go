// Package ipc is the local socket between the tray and the bridges: one per
// user, in the helper's own folder (0700), the socket itself 0600, and on
// macOS and Linux every peer's user ID is checked (DSK-40). Windows 10 1803
// and newer have AF_UNIX; there the folder in %LOCALAPPDATA% is your user's.
package ipc

import (
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/itsds/nib/helper/internal/config"
)

// SocketName is the socket's file name in the helper's folder.
const SocketName = "helper.sock"

// maxPath: macOS's sun_path holds 104 bytes, Linux's 108.
const maxPath = 100

// ErrAlreadyRunning: another tray answers on the socket (DSK-35).
var ErrAlreadyRunning = errors.New("ipc: the helper is already running")

// SocketPath is where the tray listens and the bridge connects.
func SocketPath() (string, error) {
	dir, err := config.Dir()
	if err != nil {
		return "", err
	}
	path := filepath.Join(dir, SocketName)
	if len(path) > maxPath && runtime.GOOS != "windows" {
		// A very long home folder: a private folder in /tmp, the same for
		// the tray and the bridge.
		path = filepath.Join(os.TempDir(), fmt.Sprintf("nib-%d", os.Getuid()), SocketName)
	}
	return path, nil
}

// Listen starts the tray's socket. ErrAlreadyRunning if a tray answers.
func Listen(path string) (net.Listener, error) {
	if err := privateDir(filepath.Dir(path)); err != nil {
		return nil, err
	}
	if conn, err := net.DialTimeout("unix", path, 500*time.Millisecond); err == nil {
		conn.Close()
		return nil, ErrAlreadyRunning
	}
	// Left by a tray that stopped without cleaning up.
	_ = os.Remove(path)
	listener, err := net.Listen("unix", path)
	if err != nil {
		return nil, err
	}
	if runtime.GOOS != "windows" {
		if err := os.Chmod(path, 0o600); err != nil {
			listener.Close()
			return nil, err
		}
	}
	return &peerListener{Listener: listener}, nil
}

// Dial connects a bridge to the tray.
func Dial(path string, timeout time.Duration) (net.Conn, error) {
	return net.DialTimeout("unix", path, timeout)
}

func privateDir(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		return nil
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return fmt.Errorf("ipc: %s is not a folder", dir)
	}
	if !ownedByMe(info) {
		return fmt.Errorf("ipc: %s belongs to another user", dir)
	}
	return os.Chmod(dir, 0o700)
}

// peerListener closes connections from other users before anyone reads them.
type peerListener struct {
	net.Listener
}

func (l *peerListener) Accept() (net.Conn, error) {
	for {
		conn, err := l.Listener.Accept()
		if err != nil {
			return nil, err
		}
		if samePeer(conn) {
			return conn, nil
		}
		conn.Close()
	}
}
