//go:build darwin || linux

package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"io"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func frame(t byte, p []byte) []byte {
	b := make([]byte, 5+len(p))
	b[0] = t
	binary.BigEndian.PutUint32(b[1:], uint32(len(p)))
	copy(b[5:], p)
	return b
}

// collect reads frames from r until stop returns true or the time is up.
func collect(t *testing.T, r io.Reader, stop func(out string, frames map[byte]string) bool) (string, map[byte]string) {
	t.Helper()
	frames := map[byte]string{}
	var out strings.Builder
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			ft, p, err := readFrame(r)
			if err != nil {
				return
			}
			if ft == 'o' {
				out.Write(p)
			} else {
				frames[ft] = string(p)
			}
			if stop(out.String(), frames) {
				return
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatalf("no end; output so far: %q", out.String())
	}
	return out.String(), frames
}

func TestEchoAndClose(t *testing.T) {
	s, err := start([]string{"/bin/sh"}, t.TempDir(), 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	code := make(chan int, 1)
	go func() { code <- run(s, inR, &writer{w: bufio.NewWriter(outW)}) }()
	// a background job in its own process group (as an interactive shell with job control makes it) must end too
	go inW.Write(frame('d', []byte("sleep 271828 & echo hel''lo-$((6*7))\n")))
	out, frames := collect(t, outR, func(o string, _ map[byte]string) bool { return strings.Contains(o, "hello-42") })
	if !strings.Contains(out, "hello-42") {
		t.Fatalf("output %q", out)
	}
	sid, _ := strconv.Atoi(frames['p'])
	if sid != s.pid() {
		t.Fatalf("started frame %q, pid %d", frames['p'], s.pid())
	}
	if len(sessionPIDs(sid)) < 2 {
		t.Fatalf("expected the shell and sleep in the session, got %v", sessionPIDs(sid))
	}
	go inW.Write(frame('c', nil))
	go io.Copy(io.Discard, outR)
	select {
	case <-code:
	case <-time.After(10 * time.Second):
		t.Fatal("close did not end the helper loop")
	}
	if left := sessionPIDs(sid); len(left) > 0 {
		t.Fatalf("processes left after close: %v", left)
	}
}

func TestInputEndEndsTab(t *testing.T) {
	s, err := start([]string{"/bin/sh", "-c", "sleep 314159"}, "", 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	sid := s.pid()
	var buf bytes.Buffer
	done := make(chan int, 1)
	go func() { done <- run(s, bytes.NewReader(nil), &writer{w: bufio.NewWriter(&buf)}) }()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("end of input did not end the helper loop")
	}
	if left := sessionPIDs(sid); len(left) > 0 {
		t.Fatalf("processes left: %v", left)
	}
	_ = unix.Kill(sid, 0)
}

func TestReadFrameLimits(t *testing.T) {
	big := make([]byte, 5)
	big[0] = 'd'
	binary.BigEndian.PutUint32(big[1:], maxFrame+1)
	if _, _, err := readFrame(bytes.NewReader(big)); err == nil {
		t.Fatal("a frame over the limit was taken")
	}
	if _, _, err := readFrame(bytes.NewReader([]byte{'d', 0})); err != io.EOF {
		t.Fatalf("short header: %v", err)
	}
}
