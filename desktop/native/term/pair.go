// mycel-term's second job: the <app> in Chrome extension's native messaging helper on Windows and Linux (docs/decisions/
// 20261203-desktop-chrome-pair-winlinux.md). Chrome, Edge or Brave start this program for our extension ids only (the
// host manifest's allowed_origins) with the caller's origin as the first argument (`chrome-extension://…/`): main()
// then runs pairMain instead of a terminal. The contract is the Mac helper's (../chrome-host/main.swift): each message
// (4-byte length in this computer's byte order + UTF-8 JSON) goes to the running desktop app as one line
// `{"origin":…,"request":…}` over the app's socket (Linux) or named pipe (Windows), and the app's one-line reply goes back
// the same way. No app there: {"type":"error","reason":"app_not_running"}; the app took the line but sent nothing back in
// time: "no_answer"; the endpoint is not this user's app: "refused". A local engine's run or setup (`engine.run`,
// `engine.setup`) keeps the connection open both ways until either side closes it. It keeps nothing, writes no file and
// logs nothing. Windows: the pipe's first line is the app's per-run key (pair_windows.go).
//
// Build flags (build.sh): -X main.pairAppDataDir=<the app's data folder name> -X main.pairAppExe=<the app's program
// file name> -X main.pairRelease=1 (a release build ignores MYCEL_CHROME_PAIR_SOCKET / MYCEL_CHROME_PAIR_KEY and, on
// Windows, talks only to the app's own program next to it).
package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"os"
	"sync"
	"time"
)

var (
	pairAppDataDir = "Team AX"
	pairAppExe     = ""
	pairRelease    = ""
)

const (
	pairMaxBytes = 16 * 1024
	// what a message from the extension, or a streamed line from the app, may hold (a run request carries text)
	pairStreamMaxBytes = 128 * 1024
	pairAskTimeout     = 30 * time.Second
)

var (
	errPairNotRunning = errors.New("app_not_running")
	errPairNotOurs    = errors.New("refused")
)

// a connection to the app: a socket (Linux) or a named pipe (Windows)
type pairConn interface {
	io.ReadWriteCloser
	SetDeadline(t time.Time) error
}

// the app's endpoint, its server checked and (Windows) the key sent (pair_unix.go, pair_windows.go)
type pairDialer func() (pairConn, error)

var pairOut = struct {
	sync.Mutex
	w io.Writer
}{w: os.Stdout}

func pairWrite(msg []byte) {
	pairOut.Lock()
	defer pairOut.Unlock()
	var n [4]byte
	binary.LittleEndian.PutUint32(n[:], uint32(len(msg)))
	pairOut.w.Write(append(n[:], msg...))
}

func pairRefusal(reason string) []byte { return []byte(`{"type":"error","reason":"` + reason + `"}`) }

// one message from the extension (false: the port closed, or a message past pairStreamMaxBytes)
func pairReadMessage(r io.Reader) ([]byte, bool) {
	var head [4]byte
	if _, err := io.ReadFull(r, head[:]); err != nil {
		return nil, false
	}
	n := binary.LittleEndian.Uint32(head[:])
	if n > pairStreamMaxBytes {
		return nil, false
	}
	body := make([]byte, n)
	if _, err := io.ReadFull(r, body); err != nil {
		return nil, false
	}
	return body, true
}

// the message as one line to the app: re-encoded, so no newline from the message can split it
func pairLine(origin string, body []byte) ([]byte, any, bool) {
	var request any
	if err := json.Unmarshal(body, &request); err != nil {
		return nil, nil, false
	}
	line, err := json.Marshal(map[string]any{"origin": origin, "request": request})
	if err != nil {
		return nil, nil, false
	}
	return append(line, '\n'), request, true
}

// a run, or a setup (it waits on the CLI's sign-in in the browser, longer than one round trip may take)
func pairIsRun(request any) bool {
	m, ok := request.(map[string]any)
	if !ok {
		return false
	}
	t, _ := m["type"].(string)
	return t == "engine.run" || t == "engine.setup"
}

func pairReason(err error) string {
	switch {
	case errors.Is(err, errPairNotOurs):
		return "refused"
	case errors.Is(err, errPairNotRunning):
		return "app_not_running"
	default:
		return "no_answer"
	}
}

// one round trip to the app: the line out, one line back (at most pairMaxBytes)
func pairAsk(dial pairDialer, line []byte) []byte {
	c, err := dial()
	if err != nil {
		return pairRefusal(pairReason(err))
	}
	defer c.Close()
	c.SetDeadline(time.Now().Add(pairAskTimeout))
	if _, err := c.Write(line); err != nil {
		return pairRefusal("no_answer")
	}
	r := bufio.NewReaderSize(io.LimitReader(c, pairMaxBytes+1), 4096)
	reply, err := r.ReadBytes('\n')
	if err != nil || !json.Valid(reply[:len(reply)-1]) {
		return pairRefusal("no_answer")
	}
	return reply[:len(reply)-1]
}

// a run: the connection stays open both ways until either side closes it
func pairStream(dial pairDialer, origin string, first []byte, in io.Reader) {
	c, err := dial()
	if err != nil {
		pairWrite(pairRefusal(pairReason(err)))
		return
	}
	defer c.Close()
	if _, err := c.Write(first); err != nil {
		pairWrite(pairRefusal("no_answer"))
		return
	}
	done := make(chan struct{})
	// the app's lines -> the extension
	go func() {
		defer close(done)
		r := bufio.NewReaderSize(c, 16384)
		for {
			line, err := r.ReadBytes('\n')
			if err != nil {
				return
			}
			line = line[:len(line)-1]
			if len(line) > pairStreamMaxBytes {
				return
			}
			if json.Valid(line) {
				pairWrite(line)
			}
		}
	}()
	// the extension's further messages (engine.cancel) -> the app; the port closed: the connection closes
	go func() {
		for {
			body, ok := pairReadMessage(in)
			if !ok {
				c.Close()
				return
			}
			if line, _, ok := pairLine(origin, body); ok {
				if _, err := c.Write(line); err != nil {
					return
				}
			}
		}
	}()
	<-done
}

// the helper: messages from `in` until it closes
func pairRun(dial pairDialer, origin string, in io.Reader) {
	for {
		body, ok := pairReadMessage(in)
		if !ok {
			return
		}
		line, request, ok := pairLine(origin, body)
		if !ok {
			pairWrite(pairRefusal("refused"))
			continue
		}
		if pairIsRun(request) {
			pairStream(dial, origin, line, in)
			return
		}
		if len(body) > pairMaxBytes {
			pairWrite(pairRefusal("refused"))
			continue
		}
		pairWrite(pairAsk(dial, line))
	}
}

func pairMain(origin string) {
	pairRun(pairAppDialer(), origin, bufio.NewReader(os.Stdin))
}
