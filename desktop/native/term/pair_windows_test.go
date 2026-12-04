package main

// The Windows pipe on a real named pipe (run on Windows: GOOS=windows go test -c, then the .exe there): a read waits
// while a write goes through (a streamed run's engine.cancel), Close ends a read that waits, and the whole stream path
// (pairRun) carries a cancel to an app that has written nothing yet.

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// a pipe server like the app's (byte mode, one client); it gets the server's end once a client connected
func pairTestServer(t *testing.T) (string, <-chan *os.File) {
	t.Helper()
	name := fmt.Sprintf(`\\.\pipe\mycel-term-test-%d-%d`, os.Getpid(), time.Now().UnixNano())
	n, _ := windows.UTF16PtrFromString(name)
	h, err := windows.CreateNamedPipe(n, windows.PIPE_ACCESS_DUPLEX, windows.PIPE_TYPE_BYTE|windows.PIPE_READMODE_BYTE|windows.PIPE_WAIT, 1, 4096, 4096, 0, nil)
	if err != nil {
		t.Fatalf("pipe: %v", err)
	}
	ch := make(chan *os.File, 1)
	go func() {
		err := windows.ConnectNamedPipe(h, nil)
		if err != nil && err != windows.ERROR_PIPE_CONNECTED {
			windows.CloseHandle(h)
			close(ch)
			return
		}
		ch <- os.NewFile(uintptr(h), "server")
	}()
	return name, ch
}

func pairTestClient(t *testing.T, name string) *pairPipe {
	t.Helper()
	h, err := pairOpen(name)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if !pairServerIsOurs(h) {
		t.Fatal("this process's own pipe was not taken as ours")
	}
	return &pairPipe{h: h}
}

func TestPairPipeWriteWhileReadWaits(t *testing.T) {
	name, srv := pairTestServer(t)
	c := pairTestClient(t, name)
	defer c.Close()
	s := <-srv
	defer s.Close()
	got := make(chan string, 1)
	go func() {
		line, _ := bufio.NewReader(c).ReadString('\n')
		got <- line
	}()
	time.Sleep(100 * time.Millisecond)
	wrote := make(chan error, 1)
	go func() { _, err := c.Write([]byte("{\"type\":\"engine.cancel\"}\n")); wrote <- err }()
	select {
	case err := <-wrote:
		if err != nil {
			t.Fatalf("write: %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the write waited behind the read")
	}
	line, err := bufio.NewReader(s).ReadString('\n')
	if err != nil || !strings.Contains(line, "engine.cancel") {
		t.Fatalf("server got %q %v", line, err)
	}
	s.Write([]byte("{\"type\":\"engine.end\"}\n"))
	select {
	case l := <-got:
		if l != "{\"type\":\"engine.end\"}\n" {
			t.Fatalf("read %q", l)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the read did not end")
	}
}

func TestPairPipeCloseEndsWaitingRead(t *testing.T) {
	name, srv := pairTestServer(t)
	c := pairTestClient(t, name)
	s := <-srv
	defer s.Close()
	done := make(chan error, 1)
	go func() { _, err := c.Read(make([]byte, 64)); done <- err }()
	time.Sleep(100 * time.Millisecond)
	closed := make(chan struct{})
	go func() { c.Close(); close(closed) }()
	select {
	case <-closed:
	case <-time.After(3 * time.Second):
		t.Fatal("Close waited on the read")
	}
	if err := <-done; err == nil {
		t.Fatal("the read did not fail after Close")
	}
	if _, err := c.Write([]byte("x")); err == nil {
		t.Fatal("a write after Close went through")
	}
	// a deadline closes it too
	name2, srv2 := pairTestServer(t)
	c2 := pairTestClient(t, name2)
	s2 := <-srv2
	defer s2.Close()
	c2.SetDeadline(time.Now().Add(150 * time.Millisecond))
	start := time.Now()
	if _, err := c2.Read(make([]byte, 8)); err == nil || time.Since(start) > 3*time.Second {
		t.Fatalf("deadline: %v after %v", err, time.Since(start))
	}
}

// the stream path end to end: the app reads engine.run, then engine.cancel while it has written nothing
func TestPairStreamCancelOverPipe(t *testing.T) {
	name, srv := pairTestServer(t)
	buf := pairCapture()
	dial := func() (pairConn, error) {
		h, err := pairOpen(name)
		if err != nil {
			return nil, errPairNotRunning
		}
		return &pairPipe{h: h}, nil
	}
	appGot := make(chan []string, 1)
	go func() {
		s := <-srv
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
		time.Sleep(200 * time.Millisecond)
		w.Write(pairFrame(`{"type":"engine.cancel","runId":"r"}`))
	}()
	finished := make(chan struct{})
	go func() { pairRun(dial, "o", in); close(finished) }()
	select {
	case <-finished:
	case <-time.After(5 * time.Second):
		t.Fatal("the cancel did not reach the app while the helper waited for its lines")
	}
	got := <-appGot
	if !strings.Contains(got[0], "engine.run") || !strings.Contains(got[1], "engine.cancel") {
		t.Fatalf("app got %q", got)
	}
	if fs := pairFrames(buf.Bytes()); len(fs) != 1 || !strings.Contains(fs[0], "stopped") {
		t.Fatalf("extension got %v", fs)
	}
}
