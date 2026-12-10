package main

import (
	"bytes"
	"unsafe"

	"golang.org/x/sys/unix"
)

// unlockPT: grantpt + unlockpt + ptsname of macOS (native/cmd/mycel-launcher/pty_darwin.go)
func unlockPT(fd int) (string, error) {
	if err := unix.IoctlSetInt(fd, unix.TIOCPTYGRANT, 0); err != nil {
		return "", err
	}
	if err := unix.IoctlSetInt(fd, unix.TIOCPTYUNLK, 0); err != nil {
		return "", err
	}
	var buf [128]byte
	if _, _, e := unix.Syscall(unix.SYS_IOCTL, uintptr(fd), uintptr(unix.TIOCPTYGNAME), uintptr(unsafe.Pointer(&buf[0]))); e != 0 {
		return "", e
	}
	return string(buf[:bytes.IndexByte(buf[:], 0)]), nil
}

func allPIDs() []int {
	procs, err := unix.SysctlKinfoProcSlice("kern.proc.all")
	if err != nil {
		return nil
	}
	out := make([]int, 0, len(procs))
	for i := range procs {
		out = append(out, int(procs[i].Proc.P_pid))
	}
	return out
}

func zombie(pid int) bool {
	p, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	return err != nil || p.Proc.P_stat == 5 // SZOMB
}
