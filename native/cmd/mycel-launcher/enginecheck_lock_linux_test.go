package main

import (
	"bufio"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// review of #988, 6: a second engine check waits for the one that runs (they share the check folders)
func TestSandboxCheckOneAtATime(t *testing.T) {
	checkInstall(t, "/bin/true")
	saved := allowCmd
	t.Cleanup(func() { allowCmd = saved })
	p := filepath.Join(t.TempDir(), "claude", "claude")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("#!/bin/sh\necho 2.1.340\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	allowCmd = multi{p}
	sock := filepath.Join(t.TempDir(), "s")
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: sock, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	client, err := net.DialUnix("unix", nil, &net.UnixAddr{Name: sock, Net: "unix"})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	server, err := ln.AcceptUnix()
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	sandboxCheckOpMu.Lock()
	done := make(chan struct{})
	go func() { sandboxCheckOp(&out{c: server}); close(done) }()
	select {
	case <-done:
		sandboxCheckOpMu.Unlock()
		t.Fatal("a check ran while another held the check")
	case <-time.After(300 * time.Millisecond):
	}
	sandboxCheckOpMu.Unlock()
	<-done
	line, err := bufio.NewReader(client).ReadString('\n')
	if err != nil || !strings.Contains(line, `"engines":["claude"]`) {
		t.Fatalf("%q %v", line, err)
	}
}
