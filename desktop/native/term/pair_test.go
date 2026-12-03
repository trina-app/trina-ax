package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func pairFrame(m string) []byte {
	var n [4]byte
	binary.LittleEndian.PutUint32(n[:], uint32(len(m)))
	return append(n[:], m...)
}

func pairFrames(b []byte) []string {
	var out []string
	for len(b) >= 4 {
		n := binary.LittleEndian.Uint32(b[:4])
		out = append(out, string(b[4:4+n]))
		b = b[4+n:]
	}
	return out
}

// a fake app on one end of an in-memory pipe; answer gets each first line
func pairFakeApp(answer func(line string, c net.Conn)) pairDialer {
	return func() (pairConn, error) {
		a, b := net.Pipe()
		go func() {
			line, err := bufio.NewReader(b).ReadString('\n')
			if err != nil {
				return
			}
			answer(strings.TrimSuffix(line, "\n"), b)
		}()
		return a, nil
	}
}

func pairCapture() *bytes.Buffer {
	var buf bytes.Buffer
	pairOut.w = &buf
	return &buf
}

func TestPairRoundTrip(t *testing.T) {
	buf := pairCapture()
	var got string
	d := pairFakeApp(func(line string, c net.Conn) { got = line; c.Write([]byte("{\"type\":\"pair.ok\"}\n")); c.Close() })
	pairRun(d, "chrome-extension://abc/", bytes.NewReader(pairFrame(`{"type":"pair","nonce":"n\nx"}`)))
	var m map[string]any
	if err := json.Unmarshal([]byte(got), &m); err != nil || m["origin"] != "chrome-extension://abc/" || m["request"].(map[string]any)["nonce"] != "n\nx" {
		t.Fatalf("line to the app: %q", got)
	}
	if fs := pairFrames(buf.Bytes()); len(fs) != 1 || fs[0] != `{"type":"pair.ok"}` {
		t.Fatalf("to the extension: %v", fs)
	}
}

func TestPairRefusals(t *testing.T) {
	buf := pairCapture()
	notRunning := func() (pairConn, error) { return nil, errPairNotRunning }
	notOurs := func() (pairConn, error) { return nil, errPairNotOurs }
	pairRun(notRunning, "o", bytes.NewReader(pairFrame(`{"type":"pair"}`)))
	pairRun(notOurs, "o", bytes.NewReader(pairFrame(`{"type":"pair"}`)))
	pairRun(notRunning, "o", bytes.NewReader(pairFrame(`not json`)))
	silent := pairFakeApp(func(_ string, c net.Conn) { c.Write([]byte("not json\n")); c.Close() })
	pairRun(silent, "o", bytes.NewReader(pairFrame(`{"type":"pair"}`)))
	want := []string{`{"type":"error","reason":"app_not_running"}`, `{"type":"error","reason":"refused"}`, `{"type":"error","reason":"refused"}`, `{"type":"error","reason":"no_answer"}`}
	if fs := pairFrames(buf.Bytes()); strings.Join(fs, "|") != strings.Join(want, "|") {
		t.Fatalf("got %v", fs)
	}
}

func TestPairTooLarge(t *testing.T) {
	var head [4]byte
	binary.LittleEndian.PutUint32(head[:], pairStreamMaxBytes+1)
	if _, ok := pairReadMessage(bytes.NewReader(head[:])); ok {
		t.Fatal("a message past the limit must end the helper")
	}
	buf := pairCapture()
	big := `{"type":"pair","x":"` + strings.Repeat("a", pairMaxBytes) + `"}`
	pairRun(func() (pairConn, error) { return nil, errors.New("not asked") }, "o", bytes.NewReader(pairFrame(big)))
	if fs := pairFrames(buf.Bytes()); len(fs) != 1 || fs[0] != `{"type":"error","reason":"refused"}` {
		t.Fatalf("got %v", fs)
	}
}

func TestPairStream(t *testing.T) {
	buf := pairCapture()
	cancelled := make(chan string, 1)
	d := pairFakeApp(func(line string, c net.Conn) {
		c.Write([]byte("{\"type\":\"delta\",\"text\":\"hi\"}\nnot json\n"))
		next, _ := bufio.NewReader(c).ReadString('\n')
		cancelled <- next
		c.Write([]byte("{\"type\":\"done\"}\n"))
		c.Close()
	})
	in, w := io.Pipe()
	go func() {
		w.Write(pairFrame(`{"type":"engine.run","text":"x"}`))
		time.Sleep(50 * time.Millisecond)
		w.Write(pairFrame(`{"type":"engine.cancel"}`))
	}()
	pairRun(d, "o", in)
	if !strings.Contains(<-cancelled, `engine.cancel`) {
		t.Fatal("the cancel did not reach the app")
	}
	if fs := pairFrames(buf.Bytes()); strings.Join(fs, "|") != `{"type":"delta","text":"hi"}|{"type":"done"}` {
		t.Fatalf("got %v", fs)
	}
}

// the same value as tests/unit/e-desktop-chrome-pair-winlinux.test.ts
func TestPairPipeName(t *testing.T) {
	if got := PairPipeName("Team AX", "ACME", "Kim", "Console"); got != `\\.\pipe\team-ax-chrome-pair-`+pairUserHash("acme", "kim", "console") {
		t.Fatalf("got %q", got)
	}
	if got := pairUserHash("ACME", "Kim", "Console"); got != "707211dca915bc64" {
		t.Fatalf("hash %q", got)
	}
}

// the same value as tests/unit/e-desktop-chrome-pair-winlinux.test.ts (chromePairKeyFile)
func TestPairKeyFile(t *testing.T) {
	got := PairKeyFile("L", "Team AX", "ACME", "Kim", "Console")
	if got != filepath.Join("L", "Team AX", "chrome", "pair-707211dca915bc64.key") {
		t.Fatalf("got %q", got)
	}
}
