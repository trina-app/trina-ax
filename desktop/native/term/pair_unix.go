//go:build !windows

package main

import (
	"net"
	"os"
	"path/filepath"
)

// The app's socket: <its data folder>/chrome/pair.sock, the data folder in $XDG_CONFIG_HOME or ~/.config (Electron's
// appData on Linux; both are tried: Chrome's environment may not be the app's). A development build may be pointed
// elsewhere (MYCEL_CHROME_PAIR_SOCKET, an absolute path).
func pairSocketPaths() []string {
	if pairRelease != "1" {
		if p := os.Getenv("MYCEL_CHROME_PAIR_SOCKET"); filepath.IsAbs(p) {
			return []string{p}
		}
	}
	home, _ := os.UserHomeDir()
	out := []string{}
	if x := os.Getenv("XDG_CONFIG_HOME"); filepath.IsAbs(x) {
		out = append(out, filepath.Join(x, pairAppDataDir, "chrome", "pair.sock"))
	}
	if d := filepath.Join(home, ".config", pairAppDataDir, "chrome", "pair.sock"); len(out) == 0 || out[0] != d {
		out = append(out, d)
	}
	return out
}

func pairAppDialer() pairDialer {
	return func() (pairConn, error) {
		for _, p := range pairSocketPaths() {
			c, err := net.Dial("unix", p)
			if err != nil {
				continue
			}
			// only this OS user's program (another user cannot reach the 0700 folder; checked again here)
			if !pairPeerIsMe(c.(*net.UnixConn)) {
				c.Close()
				return nil, errPairNotOurs
			}
			return c.(*net.UnixConn), nil
		}
		return nil, errPairNotRunning
	}
}
