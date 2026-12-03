// mycel-term: one terminal tab of the desktop app (docs/decisions/20261130-desktop-terminal.md). The app's main process
// starts it with pipes; it opens a pseudo-terminal, starts the shell in it and moves bytes in length-framed messages.
//
//	mycel-term -cols 80 -rows 24 -cwd <folder> -- <program> [args...]
//
// A frame is one type byte, a 4-byte big-endian length and the payload.
//
//	in  (stdin):  'd' keys for the terminal, 'r' resize (cols uint16, rows uint16), 'c' close the tab
//	out (stdout): 'p' started (the shell's process id, decimal), 'o' screen output, 'x' the shell ended (exit code,
//	              decimal), 'e' an error (text)
//
// Close ('c') or the end of stdin (the app quit or crashed) ends every process of the tab (endSession) and then the
// helper. The shell's environment is the helper's own: the app chooses it.
package main

import (
	"bufio"
	"encoding/binary"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const maxFrame = 1 << 20

// session is one running shell in a pseudo-terminal (pty_unix.go, pty_windows.go).
type session interface {
	pid() int
	write(b []byte) error
	resize(cols, rows uint16) error
	// read reads screen output; io.EOF when the terminal is closed
	read(b []byte) (int, error)
	// wait waits for the shell to end and returns its exit code
	wait() int
	// end ends every process of the tab
	end()
}

type writer struct {
	mu sync.Mutex
	w  *bufio.Writer
}

func (w *writer) frame(t byte, p []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	var h [5]byte
	h[0] = t
	binary.BigEndian.PutUint32(h[1:], uint32(len(p)))
	if _, err := w.w.Write(h[:]); err != nil {
		return err
	}
	if _, err := w.w.Write(p); err != nil {
		return err
	}
	return w.w.Flush()
}

// readFrame reads one frame; io.EOF at a clean end of input.
func readFrame(r io.Reader) (byte, []byte, error) {
	var h [5]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		if errors.Is(err, io.ErrUnexpectedEOF) {
			return 0, nil, io.EOF
		}
		return 0, nil, err
	}
	n := binary.BigEndian.Uint32(h[1:])
	if n > maxFrame {
		return 0, nil, fmt.Errorf("frame too large: %d", n)
	}
	p := make([]byte, n)
	if _, err := io.ReadFull(r, p); err != nil {
		return 0, nil, io.EOF
	}
	return h[0], p, nil
}

func main() {
	// Chrome starts this program as its native messaging helper with the caller's origin first (pair.go)
	if len(os.Args) > 1 && strings.HasPrefix(os.Args[1], "chrome-extension://") {
		pairMain(os.Args[1])
		return
	}
	cols := flag.Uint("cols", 80, "columns")
	rows := flag.Uint("rows", 24, "rows")
	cwd := flag.String("cwd", "", "working folder")
	flag.Parse()
	argv := flag.Args()
	out := &writer{w: bufio.NewWriterSize(os.Stdout, 64*1024)}
	if len(argv) == 0 {
		_ = out.frame('e', []byte("no program"))
		os.Exit(2)
	}
	s, err := start(argv, *cwd, clampSize(*cols, 80), clampSize(*rows, 24))
	if err != nil {
		_ = out.frame('e', []byte(err.Error()))
		os.Exit(1)
	}
	watchSignals(s)
	os.Exit(run(s, os.Stdin, out))
}

func clampSize(v uint, def uint16) uint16 {
	if v < 2 || v > 1000 {
		return def
	}
	return uint16(v)
}

// run moves bytes until the tab is closed or stdin ends; it returns the helper's exit code.
func run(s session, in io.Reader, out *writer) int {
	_ = out.frame('p', []byte(strconv.Itoa(s.pid())))
	readDone := make(chan struct{})
	go func() {
		defer close(readDone)
		buf := make([]byte, 32*1024)
		for {
			n, err := s.read(buf)
			if n > 0 {
				if out.frame('o', buf[:n]) != nil {
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	go func() {
		code := s.wait()
		// the rest of the output first (a short wait: a process that keeps the terminal open keeps it going)
		<-readDoneOrSoon(readDone)
		_ = out.frame('x', []byte(strconv.Itoa(code)))
	}()
	for {
		t, p, err := readFrame(in)
		if err != nil {
			s.end()
			return 0
		}
		switch t {
		case 'd':
			_ = s.write(p)
		case 'r':
			if len(p) == 4 {
				_ = s.resize(clampSize(uint(binary.BigEndian.Uint16(p[0:2])), 80), clampSize(uint(binary.BigEndian.Uint16(p[2:4])), 24))
			}
		case 'c':
			s.end()
			return 0
		}
	}
}

// readDoneOrSoon: done, or closed after a short wait
func readDoneOrSoon(done <-chan struct{}) <-chan struct{} {
	c := make(chan struct{})
	go func() {
		select {
		case <-done:
		case <-time.After(300 * time.Millisecond):
		}
		close(c)
	}()
	return c
}
