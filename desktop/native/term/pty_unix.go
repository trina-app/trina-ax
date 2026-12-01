//go:build darwin || linux

// The pseudo-terminal of macOS and Linux (from native/cmd/mycel-launcher/pty.go): /dev/ptmx, the shell in a new session
// with the terminal as its controlling terminal.
package main

import (
	"errors"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

type unixSession struct {
	cmd    *exec.Cmd
	master *os.File
	mu     sync.Mutex
	ended  bool
}

func start(argv []string, cwd string, cols, rows uint16) (session, error) {
	mfd, err := unix.Open("/dev/ptmx", unix.O_RDWR|unix.O_NOCTTY|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, err
	}
	name, err := unlockPT(mfd)
	if err != nil {
		unix.Close(mfd)
		return nil, err
	}
	sfd, err := unix.Open(name, unix.O_RDWR|unix.O_NOCTTY|unix.O_CLOEXEC, 0)
	if err != nil {
		unix.Close(mfd)
		return nil, err
	}
	slave := os.NewFile(uintptr(sfd), name)
	defer slave.Close()
	if err := unix.IoctlSetWinsize(sfd, unix.TIOCSWINSZ, &unix.Winsize{Row: rows, Col: cols}); err != nil {
		unix.Close(mfd)
		return nil, err
	}
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Dir = cwd
	cmd.Stdin, cmd.Stdout, cmd.Stderr = slave, slave, slave
	// a new session (its id is the shell's pid) with the terminal as its controlling terminal (fd 0 of the child)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true, Ctty: 0}
	if err := cmd.Start(); err != nil {
		unix.Close(mfd)
		return nil, err
	}
	return &unixSession{cmd: cmd, master: os.NewFile(uintptr(mfd), "ptmx")}, nil
}

func (s *unixSession) pid() int { return s.cmd.Process.Pid }

func (s *unixSession) write(b []byte) error {
	_, err := s.master.Write(b)
	return err
}

func (s *unixSession) resize(cols, rows uint16) error {
	return unix.IoctlSetWinsize(int(s.master.Fd()), unix.TIOCSWINSZ, &unix.Winsize{Row: rows, Col: cols})
}

func (s *unixSession) read(b []byte) (int, error) {
	n, err := s.master.Read(b)
	if err != nil && n == 0 {
		// Linux: EIO when every process closed the terminal; macOS: end of file
		return 0, errors.New("terminal closed")
	}
	return n, nil
}

func (s *unixSession) wait() int {
	err := s.cmd.Wait()
	if err == nil {
		return 0
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		if ws, ok := ee.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
			return 128 + int(ws.Signal())
		}
		return ee.ExitCode()
	}
	return -1
}

// end: SIGHUP to every process of the shell's session (what a closed terminal window does), then SIGKILL to the ones
// still there after a short wait. A process that started a session of its own (a daemon) is not in the tab any more.
func (s *unixSession) end() {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	s.ended = true
	s.mu.Unlock()
	sid := s.cmd.Process.Pid
	signalSession(sid, unix.SIGHUP)
	_ = unix.Kill(-sid, unix.SIGCONT)
	deadline := time.Now().Add(1500 * time.Millisecond)
	for time.Now().Before(deadline) && len(sessionPIDs(sid)) > 0 {
		time.Sleep(50 * time.Millisecond)
	}
	signalSession(sid, unix.SIGKILL)
	_ = s.master.Close()
}

func signalSession(sid int, sig unix.Signal) {
	_ = unix.Kill(-sid, sig)
	for _, p := range sessionPIDs(sid) {
		_ = unix.Kill(p, sig)
	}
}

// sessionPIDs: the live processes whose session is sid (zombies are skipped: they are already gone)
func sessionPIDs(sid int) []int {
	var out []int
	for _, p := range allPIDs() {
		if p <= 1 || p == os.Getpid() {
			continue
		}
		if s, err := unix.Getsid(p); err == nil && s == sid && !zombie(p) {
			out = append(out, p)
		}
	}
	return out
}
