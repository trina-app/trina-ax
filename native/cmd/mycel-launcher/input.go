// Messages written into a running engine's stdin after it started (docs/AGENTS/plan/20261207-0147-background-work-and-
// steer.md, PR 3): the server's way to hand a running answer the person's next message, as Claude Code's own stream-json
// input does between tool calls.
//
//	{"op":"input","id":"<server's id>","line":"<one stream-json line>"}
//	  -> {"ev":"input","id":…,"ok":true} | {"ev":"input","id":…,"ok":false,"error":"…"}
//	{"op":"close-input"}                           -> stdin closed (no answer)
//
// Only a turn whose request asked for it (stdinOpen) keeps its stdin open after the request's own `stdin`; every other
// turn gets that text and an end of file at once, as before. A server finds this op in the status ("ops": "input")
// and uses its own queue with a launcher that lacks it.
//
// The line is checked here as well as on the server, so a server bug or a compromised server process cannot steer the
// engine with anything but a person's plain text: exactly
//
//	{"type":"user","message":{"role":"user","content":[{"type":"text","text":"…"}, …]},"priority":"next"}
//
// on one line, at most maxInputLine bytes. Every other type (control_request, control_response, keep_alive, …), other
// keys at any level, non-text content (images, tool results, documents), another role or priority ("now" would cut the
// running answer), more than one line and anything longer is refused. Keys are compared exactly, through a map: Go's
// struct decoding matches keys without regard to case, so {"type":"control_request","Type":"user"} would pass a
// struct while the engine (JavaScript) reads type "control_request". A key twice is refused too, so no reader can pick
// a different copy than this check did.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"unicode/utf8"
)

// maxInputLine: one input line at most (a message is at most 200,000 characters, MESSAGE_TEXT_MAX: up to ~800 KB of
// UTF-8 and JSON escapes)
const maxInputLine = 1 << 20

// maxInputQueue: lines waiting to be written while the engine has not read the ones before
const maxInputQueue = 32

func exactKeys(raw json.RawMessage, want ...string) (map[string]json.RawMessage, error) {
	if err := noDuplicateKeys(raw); err != nil {
		return nil, err
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil || m == nil {
		return nil, errors.New("not an object")
	}
	if len(m) != len(want) {
		return nil, fmt.Errorf("keys must be exactly %v", want)
	}
	for _, k := range want {
		if _, ok := m[k]; !ok {
			return nil, fmt.Errorf("keys must be exactly %v", want)
		}
	}
	return m, nil
}

// noDuplicateKeys: the object's own keys, each once (Go keeps the last of a key given twice; another reader could
// keep the first)
func noDuplicateKeys(raw json.RawMessage) error {
	d := json.NewDecoder(bytes.NewReader(raw))
	t, err := d.Token()
	if err != nil || t != json.Delim('{') {
		return errors.New("not an object")
	}
	seen := map[string]bool{}
	for d.More() {
		k, err := d.Token()
		if err != nil {
			return errors.New("bad object")
		}
		ks, _ := k.(string)
		if seen[ks] {
			return fmt.Errorf("key %q twice", ks)
		}
		seen[ks] = true
		var skip json.RawMessage
		if err := d.Decode(&skip); err != nil {
			return errors.New("bad value")
		}
	}
	return nil
}

// isString: the raw value is a JSON string itself. json.Unmarshal of null into a string leaves it as it was and returns
// no error, so null (or a missing value read as null) would pass as "" without this.
func isString(raw json.RawMessage) bool {
	raw = bytes.TrimSpace(raw)
	return len(raw) > 0 && raw[0] == '"'
}

func exactString(raw json.RawMessage, want string) bool {
	var s string
	return isString(raw) && json.Unmarshal(raw, &s) == nil && s == want
}

// validInputLine: nil when the line is one plain-text user message for the running answer (see the file comment)
func validInputLine(line string) error {
	if len(line) == 0 {
		return errors.New("empty")
	}
	if len(line) > maxInputLine {
		return fmt.Errorf("longer than %d bytes", maxInputLine)
	}
	if !utf8.ValidString(line) {
		return errors.New("not UTF-8")
	}
	for i := 0; i < len(line); i++ {
		if line[i] == '\n' || line[i] == '\r' {
			return errors.New("more than one line")
		}
	}
	raw := json.RawMessage(line)
	if !json.Valid(raw) {
		return errors.New("not JSON")
	}
	top, err := exactKeys(raw, "type", "message", "priority")
	if err != nil {
		return err
	}
	if !exactString(top["type"], "user") {
		return errors.New(`type must be "user"`)
	}
	if !exactString(top["priority"], "next") {
		return errors.New(`priority must be "next"`)
	}
	msg, err := exactKeys(top["message"], "role", "content")
	if err != nil {
		return fmt.Errorf("message: %v", err)
	}
	if !exactString(msg["role"], "user") {
		return errors.New(`message.role must be "user"`)
	}
	var blocks []json.RawMessage
	if c := bytes.TrimSpace(msg["content"]); len(c) == 0 || c[0] != '[' {
		return errors.New("message.content must be a list of text blocks")
	}
	if err := json.Unmarshal(msg["content"], &blocks); err != nil || len(blocks) == 0 {
		return errors.New("message.content must be a list of text blocks")
	}
	for _, b := range blocks {
		blk, err := exactKeys(b, "type", "text")
		if err != nil {
			return fmt.Errorf("content block: %v", err)
		}
		if !exactString(blk["type"], "text") {
			return errors.New(`content blocks must be "text"`)
		}
		var t string
		if !isString(blk["text"]) || json.Unmarshal(blk["text"], &t) != nil {
			return errors.New("text must be a string")
		}
	}
	return nil
}

// stdinFeed writes the request's stdin, then (stdinOpen) the input lines the server sends, in order, to the engine.
// Without stdinOpen it closes stdin right after the request's own text, as before.
type stdinFeed struct {
	open   bool
	mu     sync.Mutex
	lines  chan []byte
	closed bool
}

func newStdinFeed(open bool) *stdinFeed {
	return &stdinFeed{open: open, lines: make(chan []byte, maxInputQueue)}
}

// push queues one checked line; the answer for the server ("" = taken)
func (f *stdinFeed) push(line string) string {
	if !f.open {
		return "this turn's input is closed"
	}
	if err := validInputLine(line); err != nil {
		return "refused: " + err.Error()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.closed {
		return "this turn's input is closed"
	}
	select {
	case f.lines <- append([]byte(line), '\n'):
		return ""
	default:
		return "too many lines waiting"
	}
}

// close: no more lines (the engine reads an end of file after the ones queued)
func (f *stdinFeed) close() {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.closed {
		f.closed = true
		close(f.lines)
	}
}

// run writes into the engine's stdin until the input closes or a write fails (the engine is gone)
func (f *stdinFeed) run(w io.WriteCloser, first string) {
	defer w.Close()
	if _, err := w.Write([]byte(first)); err != nil {
		return
	}
	if !f.open {
		return
	}
	for l := range f.lines {
		if _, err := w.Write(l); err != nil {
			return
		}
	}
}
