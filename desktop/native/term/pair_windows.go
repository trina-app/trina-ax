package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	pairKernel32                    = windows.NewLazySystemDLL("kernel32.dll")
	procGetNamedPipeServerProcessId = pairKernel32.NewProc("GetNamedPipeServerProcessId")
	procWaitNamedPipeW              = pairKernel32.NewProc("WaitNamedPipeW")
)

// The app's pipe and its per-run key file (the app writes both names the same way: desktop/src/common/chrome-pair.ts).
// The key file is in the person's %LOCALAPPDATA% (theirs alone): another user of the computer, who can see the pipe's
// name, cannot read it. A development build may be pointed elsewhere (MYCEL_CHROME_PAIR_SOCKET, MYCEL_CHROME_PAIR_KEY).
func pairPipeName() string {
	if pairRelease != "1" {
		if p := os.Getenv("MYCEL_CHROME_PAIR_SOCKET"); strings.HasPrefix(p, `\\.\pipe\`) {
			return p
		}
	}
	return PairPipeName(pairAppDataDir, os.Getenv("USERDOMAIN"), os.Getenv("USERNAME"), os.Getenv("SESSIONNAME"))
}

func pairKeyFile() string {
	if pairRelease != "1" {
		if p := os.Getenv("MYCEL_CHROME_PAIR_KEY"); filepath.IsAbs(p) {
			return p
		}
	}
	return PairKeyFile(os.Getenv("LOCALAPPDATA"), pairAppDataDir, os.Getenv("USERDOMAIN"), os.Getenv("USERNAME"), os.Getenv("SESSIONNAME"))
}

// A pipe opened without FILE_FLAG_OVERLAPPED: Windows runs its reads and writes one at a time. Fine for a pair round
// trip; a streamed local-engine run (not offered on Windows: the app's engines are Mac-only) would need overlapped I/O
// so that a cancel could be written while a read waits.
type pairPipe struct {
	f     *os.File
	mu    sync.Mutex
	timer *time.Timer
}

func (p *pairPipe) Read(b []byte) (int, error)  { return p.f.Read(b) }
func (p *pairPipe) Write(b []byte) (int, error) { return p.f.Write(b) }
func (p *pairPipe) Close() error {
	p.mu.Lock()
	if p.timer != nil {
		p.timer.Stop()
	}
	p.mu.Unlock()
	return p.f.Close()
}

// a blocking pipe has no deadline of its own: past it, the pipe is closed (the read in progress ends)
func (p *pairPipe) SetDeadline(t time.Time) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.timer != nil {
		p.timer.Stop()
	}
	if !t.IsZero() {
		p.timer = time.AfterFunc(time.Until(t), func() { p.f.Close() })
	}
	return nil
}

// open the pipe for identification only (the server cannot act as this user); a busy pipe (several profiles at once)
// is waited for up to 2 s
func pairOpen(name string) (windows.Handle, error) {
	n, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return 0, err
	}
	for i := 0; ; i++ {
		h, err := windows.CreateFile(n, windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING,
			windows.SECURITY_SQOS_PRESENT|windows.SECURITY_IDENTIFICATION, 0)
		if err == nil {
			return h, nil
		}
		if !errors.Is(err, windows.ERROR_PIPE_BUSY) || i >= 3 {
			return 0, err
		}
		procWaitNamedPipeW.Call(uintptr(unsafe.Pointer(n)), 700)
	}
}

func pairAppDialer() pairDialer {
	return func() (pairConn, error) {
		h, err := pairOpen(pairPipeName())
		if err != nil {
			return nil, errPairNotRunning
		}
		// a pipe's name is visible to every user of the computer: nothing goes to a server that is not this user's app
		if !pairServerIsOurs(h) {
			windows.CloseHandle(h)
			return nil, errPairNotOurs
		}
		c := &pairPipe{f: os.NewFile(uintptr(h), "pair-pipe")}
		key, err := os.ReadFile(pairKeyFile())
		k := strings.TrimSpace(string(key))
		if err != nil || len(k) != 64 {
			c.Close()
			return nil, errPairNotRunning
		}
		if _, err := c.Write([]byte(`{"key":"` + k + `"}` + "\n")); err != nil {
			c.Close()
			return nil, errPairNotRunning
		}
		return c, nil
	}
}

// The pipe's owner (from the handle) and the process serving it (its token) are this user; in a release build that
// process is the app's program next to this helper. A server that cannot be looked at is refused.
func pairServerIsOurs(h windows.Handle) bool {
	mine, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return false
	}
	sd, err := windows.GetSecurityInfo(h, windows.SE_KERNEL_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return false
	}
	owner, _, err := sd.Owner()
	if err != nil || owner == nil {
		return false
	}
	admins, _ := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if !windows.EqualSid(owner, mine.User.Sid) && !(admins != nil && windows.EqualSid(owner, admins)) {
		return false
	}
	var pid uint32
	if r, _, _ := procGetNamedPipeServerProcessId.Call(uintptr(h), uintptr(unsafe.Pointer(&pid))); r == 0 || pid == 0 {
		return false
	}
	p, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(p)
	var tok windows.Token
	if err := windows.OpenProcessToken(p, windows.TOKEN_QUERY, &tok); err != nil {
		return false
	}
	defer tok.Close()
	theirs, err := tok.GetTokenUser()
	if err != nil || !windows.EqualSid(theirs.User.Sid, mine.User.Sid) {
		return false
	}
	if pairRelease != "1" {
		return true
	}
	buf := make([]uint16, windows.MAX_LONG_PATH)
	n := uint32(len(buf))
	if err := windows.QueryFullProcessImageName(p, 0, &buf[0], &n); err != nil {
		return false
	}
	self, err := os.Executable()
	if err != nil || pairAppExe == "" {
		return false
	}
	got := strings.TrimPrefix(windows.UTF16ToString(buf[:n]), `\\?\`)
	return strings.EqualFold(filepath.Clean(got), filepath.Join(filepath.Dir(self), pairAppExe))
}
