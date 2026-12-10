//go:build !windows

package main

// The stream path on a real Unix socket (Linux, a Mac): the app reads engine.run, then engine.cancel while it has
// written nothing (a socket reads and writes at once: nothing waits behind the helper's read).

import (
	"bufio"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestPairStreamCancelOverUnixSocket(t *testing.T) {
	dir, err := os.MkdirTemp("", "pt")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "p.sock")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	buf := pairCapture()
	dial := func() (pairConn, error) {
		c, err := net.Dial("unix", sock)
		if err != nil {
			return nil, errPairNotRunning
		}
		return c.(*net.UnixConn), nil
	}
	appGot := make(chan []string, 1)
	go func() {
		s, err := l.Accept()
		if err != nil {
			return
		}
		defer s.Close()
		r := bufio.NewReader(s)
		first, _ := r.ReadString('\n')
		second, _ := r.ReadString('\n')
		s.Write([]byte("{\"type\":\"engine.end\",\"status\":\"stopped\"}\n"))
		appGot <- []string{first, second}
	}()
	in, w := io.Pipe()
	go func() {
		w.Write(pairFrame(`{"type":"engine.run","text":"x"}`))
		time.Sleep(100 * time.Millisecond)
		w.Write(pairFrame(`{"type":"engine.cancel","runId":"r"}`))
	}()
	finished := make(chan struct{})
	go func() { pairRun(dial, "o", in); close(finished) }()
	select {
	case <-finished:
	case <-time.After(5 * time.Second):
		t.Fatal("the cancel did not reach the app")
	}
	got := <-appGot
	if !strings.Contains(got[0], "engine.run") || !strings.Contains(got[1], "engine.cancel") {
		t.Fatalf("app got %q", got)
	}
	if fs := pairFrames(buf.Bytes()); len(fs) != 1 || !strings.Contains(fs[0], "stopped") {
		t.Fatalf("extension got %v", fs)
	}
}
