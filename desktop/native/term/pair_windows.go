package main

import (
	"errors"
	"io"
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

// The pipe is opened with FILE_FLAG_OVERLAPPED, and each Read and Write is its own overlapped call with its own event:
// a streamed local-engine run reads the app's lines while the extension's engine.cancel is written on the same handle
// (a pipe opened without the flag runs one call at a time, so the cancel waited behind the read until the CLI printed
// something). Close cancels the calls in progress (CancelIoEx), waits for them to end, then closes the handle; a
// deadline past is a Close.
type pairPipe struct {
	h      windows.Handle
	mu     sync.Mutex
	closed bool
	busy   sync.WaitGroup
	timer  *time.Timer
	// the calls in progress: held here so their memory is on the heap and reachable until the kernel is done with it
	ops map[*pairOp]struct{}
}

var errPairClosed = errors.New("pipe closed")

// one overlapped call; the buffer and the OVERLAPPED live on the heap (the kernel writes them until the call ends)
func (p *pairPipe) io(b []byte, write bool) (int, error) {
	if len(b) == 0 {
		return 0, nil
	}
	ev, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return 0, err
	}
	defer windows.CloseHandle(ev)
	op := &pairOp{buf: make([]byte, len(b))}
	op.ov.HEvent = ev
	p.mu.Lock()
	if p.closed {
		p.mu.Unlock()
		return 0, errPairClosed
	}
	p.busy.Add(1)
	if p.ops == nil {
		p.ops = map[*pairOp]struct{}{}
	}
	p.ops[op] = struct{}{}
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		delete(p.ops, op)
		p.mu.Unlock()
		p.busy.Done()
	}()
	if write {
		copy(op.buf, b)
		err = windows.WriteFile(p.h, op.buf, nil, &op.ov)
	} else {
		err = windows.ReadFile(p.h, op.buf, nil, &op.ov)
	}
	if err != nil && !errors.Is(err, windows.ERROR_IO_PENDING) {
		if errors.Is(err, windows.ERROR_BROKEN_PIPE) || errors.Is(err, windows.ERROR_PIPE_NOT_CONNECTED) {
			return 0, io.EOF
		}
		return 0, err
	}
	// a Close that came between the check above and this call: its CancelIoEx ran before the call started
	p.mu.Lock()
	closing := p.closed
	p.mu.Unlock()
	if closing {
		windows.CancelIoEx(p.h, &op.ov)
	}
	var n uint32
	err = windows.GetOverlappedResult(p.h, &op.ov, &n, true)
	if err != nil {
		if errors.Is(err, windows.ERROR_BROKEN_PIPE) || errors.Is(err, windows.ERROR_PIPE_NOT_CONNECTED) {
			return 0, io.EOF
		}
		if errors.Is(err, windows.ERROR_OPERATION_ABORTED) {
			return 0, errPairClosed
		}
		// a message longer than the buffer: the rest comes with the next read
		if !(errors.Is(err, windows.ERROR_MORE_DATA) && !write) {
			return int(n), err
		}
	}
	if !write {
		copy(b, op.buf[:n])
		if n == 0 {
			return 0, io.EOF
		}
	}
	return int(n), nil
}

type pairOp struct {
	ov  windows.Overlapped
	buf []byte
}

func (p *pairPipe) Read(b []byte) (int, error) { return p.io(b, false) }
func (p *pairPipe) Write(b []byte) (int, error) {
	// WriteFile on a byte pipe may take part of it: the rest goes after
	done := 0
	for done < len(b) {
		n, err := p.io(b[done:], true)
		done += n
		if err != nil {
			return done, err
		}
		if n == 0 {
			return done, io.ErrShortWrite
		}
	}
	return done, nil
}

func (p *pairPipe) Close() error {
	p.mu.Lock()
	if p.timer != nil {
		p.timer.Stop()
	}
	if p.closed {
		p.mu.Unlock()
		return nil
	}
	p.closed = true
	p.mu.Unlock()
	windows.CancelIoEx(p.h, nil)
	p.busy.Wait()
	return windows.CloseHandle(p.h)
}

// past the deadline, the pipe is closed (the calls in progress end)
func (p *pairPipe) SetDeadline(t time.Time) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.timer != nil {
		p.timer.Stop()
	}
	if !t.IsZero() {
		p.timer = time.AfterFunc(time.Until(t), func() { p.Close() })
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
			windows.FILE_FLAG_OVERLAPPED|windows.SECURITY_SQOS_PRESENT|windows.SECURITY_IDENTIFICATION, 0)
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
		c := &pairPipe{h: h}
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
