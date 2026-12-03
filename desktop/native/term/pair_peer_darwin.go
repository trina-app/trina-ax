package main

import (
	"net"
	"os"

	"golang.org/x/sys/unix"
)

// the socket's server runs as this OS user (LOCAL_PEERCRED; a Mac runs this only in tests: the app ships the Swift
// helper there)
func pairPeerIsMe(c *net.UnixConn) bool {
	raw, err := c.SyscallConn()
	if err != nil {
		return false
	}
	ok := false
	raw.Control(func(fd uintptr) {
		cred, err := unix.GetsockoptXucred(int(fd), unix.SOL_LOCAL, unix.LOCAL_PEERCRED)
		ok = err == nil && int(cred.Uid) == os.Getuid()
	})
	return ok
}
