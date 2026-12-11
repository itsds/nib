package ipc

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/itsds/nib/helper/internal/config"
)

func tempHome(t *testing.T) string {
	t.Helper()
	// Short: socket paths have a length limit.
	dir, err := os.MkdirTemp("", "nib")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	t.Setenv(config.HomeEnv, filepath.Join(dir, "h"))
	return dir
}

func TestSocket(t *testing.T) {
	t.Run("DSK-40: the socket is your user's only, and a peer of your user gets through", func(t *testing.T) {
		tempHome(t)
		path, err := SocketPath()
		if err != nil {
			t.Fatal(err)
		}
		l, err := Listen(path)
		if err != nil {
			t.Fatal(err)
		}
		defer l.Close()
		if runtime.GOOS != "windows" {
			info, _ := os.Stat(path)
			if info.Mode().Perm() != 0o600 {
				t.Fatalf("socket mode %v", info.Mode().Perm())
			}
			dir, _ := os.Stat(filepath.Dir(path))
			if dir.Mode().Perm() != 0o700 {
				t.Fatalf("folder mode %v", dir.Mode().Perm())
			}
		}
		accepted := make(chan error, 1)
		go func() {
			conn, err := l.Accept()
			if err == nil {
				conn.Close()
			}
			accepted <- err
		}()
		conn, err := Dial(path, time.Second)
		if err != nil {
			t.Fatal(err)
		}
		conn.Close()
		if err := <-accepted; err != nil {
			t.Fatal(err)
		}
	})

	t.Run("DSK-35: a second tray finds the first one answering", func(t *testing.T) {
		tempHome(t)
		path, _ := SocketPath()
		l, err := Listen(path)
		if err != nil {
			t.Fatal(err)
		}
		defer l.Close()
		go func() {
			for {
				c, err := l.Accept()
				if err != nil {
					return
				}
				c.Close()
			}
		}()
		if _, err := Listen(path); !errors.Is(err, ErrAlreadyRunning) {
			t.Fatalf("want ErrAlreadyRunning, got %v", err)
		}
	})

	t.Run("DSK-35: a socket left by a tray that crashed is replaced", func(t *testing.T) {
		tempHome(t)
		path, _ := SocketPath()
		l, err := Listen(path)
		if err != nil {
			t.Fatal(err)
		}
		// Close without removing the file, as a crash would leave it.
		if ul, ok := l.(*peerListener).Listener.(interface{ SetUnlinkOnClose(bool) }); ok {
			ul.SetUnlinkOnClose(false)
		}
		l.Close()
		again, err := Listen(path)
		if err != nil {
			t.Fatalf("stale socket: %v", err)
		}
		again.Close()
	})

	t.Run("DSK-40: a folder of another user is refused", func(t *testing.T) {
		if runtime.GOOS == "windows" || os.Getuid() == 0 {
			t.Skip("needs a non-root Unix user")
		}
		if err := privateDir("/"); err == nil {
			t.Fatal("accepted / as a private folder")
		}
	})
}
