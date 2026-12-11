package ipc

import (
	"net"
	"os"
)

// On Windows the socket lives in %LOCALAPPDATA%\Nib, which only your user
// (and administrators) can open: AF_UNIX has no peer credentials there.
func ownedByMe(os.FileInfo) bool { return true }

func samePeer(net.Conn) bool { return true }
