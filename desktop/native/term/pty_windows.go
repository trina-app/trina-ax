// The pseudo-console of Windows (ConPTY, Windows 10 1809 and later). The shell and everything it starts run in a job
// object that ends every process in it when the helper closes it (or when the helper ends in any way).
package main

import (
	"errors"
	"os"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

type winSession struct {
	proc   windows.Handle
	job    windows.Handle
	hpc    windows.Handle
	in     *os.File
	out    *os.File
	pidNum int
	mu     sync.Mutex
	ended  bool
}

func start(argv []string, cwd string, cols, rows uint16) (session, error) {
	var inR, inW, outR, outW windows.Handle
	if err := windows.CreatePipe(&inR, &inW, nil, 0); err != nil {
		return nil, err
	}
	if err := windows.CreatePipe(&outR, &outW, nil, 0); err != nil {
		windows.CloseHandle(inR)
		windows.CloseHandle(inW)
		return nil, err
	}
	var hpc windows.Handle
	if err := windows.CreatePseudoConsole(windows.Coord{X: int16(cols), Y: int16(rows)}, inR, outW, 0, &hpc); err != nil {
		for _, h := range []windows.Handle{inR, inW, outR, outW} {
			windows.CloseHandle(h)
		}
		return nil, err
	}
	// the pseudo-console has its own copies now
	windows.CloseHandle(inR)
	windows.CloseHandle(outW)
	s := &winSession{hpc: hpc, in: os.NewFile(uintptr(inW), "conin"), out: os.NewFile(uintptr(outR), "conout")}
	fail := func(err error) (session, error) {
		windows.ClosePseudoConsole(hpc)
		s.in.Close()
		s.out.Close()
		if s.job != 0 {
			windows.CloseHandle(s.job)
		}
		return nil, err
	}

	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return fail(err)
	}
	s.job = job
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		return fail(err)
	}

	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return fail(err)
	}
	defer attrs.Delete()
	// the attribute's value is the handle itself, not a pointer to it
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, *(*unsafe.Pointer)(unsafe.Pointer(&hpc)), unsafe.Sizeof(hpc)); err != nil {
		return fail(err)
	}
	si := windows.StartupInfoEx{}
	si.Cb = uint32(unsafe.Sizeof(si))
	// no standard handles of the helper (its pipes to the app): the shell gets the pseudo-console's
	si.Flags = windows.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = windows.InvalidHandle, windows.InvalidHandle, windows.InvalidHandle
	si.ProcThreadAttributeList = attrs.List()

	cmdline, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(argv))
	if err != nil {
		return fail(err)
	}
	var dir *uint16
	if cwd != "" {
		if dir, err = windows.UTF16PtrFromString(cwd); err != nil {
			return fail(err)
		}
	}
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_SUSPENDED)
	if err := windows.CreateProcess(nil, cmdline, nil, nil, false, flags, nil, dir, &si.StartupInfo, &pi); err != nil {
		return fail(err)
	}
	if err := windows.AssignProcessToJobObject(job, pi.Process); err != nil {
		windows.TerminateProcess(pi.Process, 1)
		windows.CloseHandle(pi.Thread)
		windows.CloseHandle(pi.Process)
		return fail(err)
	}
	windows.ResumeThread(pi.Thread)
	windows.CloseHandle(pi.Thread)
	s.proc = pi.Process
	s.pidNum = int(pi.ProcessId)
	return s, nil
}

func (s *winSession) pid() int { return s.pidNum }

func (s *winSession) write(b []byte) error {
	_, err := s.in.Write(b)
	return err
}

func (s *winSession) resize(cols, rows uint16) error {
	return windows.ResizePseudoConsole(s.hpc, windows.Coord{X: int16(cols), Y: int16(rows)})
}

func (s *winSession) read(b []byte) (int, error) {
	n, err := s.out.Read(b)
	if err != nil && n == 0 {
		return 0, errors.New("terminal closed")
	}
	return n, nil
}

func (s *winSession) wait() int {
	_, _ = windows.WaitForSingleObject(s.proc, windows.INFINITE)
	var code uint32
	if err := windows.GetExitCodeProcess(s.proc, &code); err != nil {
		return -1
	}
	return int(code)
}

// end: every process in the tab's job ends, then the pseudo-console closes
func (s *winSession) end() {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	s.ended = true
	s.mu.Unlock()
	_ = windows.TerminateJobObject(s.job, 1)
	windows.ClosePseudoConsole(s.hpc)
	_ = s.in.Close()
	windows.CloseHandle(s.job)
}
