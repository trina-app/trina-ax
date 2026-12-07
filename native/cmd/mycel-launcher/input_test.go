package main

import (
	"bytes"
	"io"
	"strings"
	"sync"
	"testing"
)

const goodLine = `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"also add C"}]},"priority":"next"}`

func TestInputLineAccepted(t *testing.T) {
	for _, l := range []string{
		goodLine,
		`{"priority":"next","message":{"content":[{"text":"a","type":"text"},{"type":"text","text":"b\n\"c\""}],"role":"user"},"type":"user"}`,
		`{"type":"user","message":{"role":"user","content":[{"type":"text","text":"한국어 ✓  "}]},"priority":"next"}`,
	} {
		if err := validInputLine(l); err != nil {
			t.Fatalf("refused %s: %v", l, err)
		}
	}
}

func TestInputLineRefused(t *testing.T) {
	big := `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"` + strings.Repeat("x", maxInputLine) + `"}]},"priority":"next"}`
	cases := map[string]string{
		"empty":                     ``,
		"not json":                  `hello`,
		"two lines":                 goodLine + "\n" + goodLine,
		"trailing newline":          goodLine + "\n",
		"carriage return":           strings.Replace(goodLine, `"next"}`, `"next"}`+"\r", 1),
		"newline inside a value":    strings.Replace(goodLine, "also add C", "also\nadd C", 1),
		"oversize":                  big,
		"control_request":           `{"type":"control_request","request_id":"1","request":{"subtype":"interrupt"}}`,
		"control_request as user":   `{"type":"control_request","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"next"}`,
		"control_response":          `{"type":"control_response","response":{"subtype":"success","request_id":"1"}}`,
		"keep_alive":                `{"type":"keep_alive"}`,
		"assistant":                 `{"type":"assistant","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"next"}`,
		"case trick":                `{"type":"control_request","Type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"next"}`,
		"capital key":               `{"Type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"next"}`,
		"duplicate type":            `{"type":"control_request","type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"next"}`,
		"duplicate inner text":      `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"x","text":"y"}]},"priority":"next"}`,
		"priority now":              strings.Replace(goodLine, `"next"`, `"now"`, 1),
		"priority later":            strings.Replace(goodLine, `"next"`, `"later"`, 1),
		"no priority":               `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]}}`,
		"extra top key":             strings.Replace(goodLine, `"priority":"next"}`, `"priority":"next","session_id":"x"}`, 1),
		"parent_tool_use_id":        strings.Replace(goodLine, `"priority":"next"}`, `"priority":"next","parent_tool_use_id":"t1"}`, 1),
		"role assistant":            strings.Replace(goodLine, `"role":"user"`, `"role":"assistant"`, 1),
		"extra message key":         strings.Replace(goodLine, `"role":"user",`, `"role":"user","model":"x",`, 1),
		"content string":            `{"type":"user","message":{"role":"user","content":"x"},"priority":"next"}`,
		"content empty":             `{"type":"user","message":{"role":"user","content":[]},"priority":"next"}`,
		"image block":               `{"type":"user","message":{"role":"user","content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"AA=="}}]},"priority":"next"}`,
		"tool_result block":         `{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"x"}]},"priority":"next"}`,
		"document block":            `{"type":"user","message":{"role":"user","content":[{"type":"document","source":{"type":"text","media_type":"text/plain","data":"x"}}]},"priority":"next"}`,
		"text block with cache key": `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"x","cache_control":{"type":"ephemeral"}}]},"priority":"next"}`,
		"text not a string":         `{"type":"user","message":{"role":"user","content":[{"type":"text","text":1}]},"priority":"next"}`,
		"text null":                 `{"type":"user","message":{"role":"user","content":[{"type":"text","text":null}]},"priority":"next"}`,
		"type null":                 `{"type":null,"message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":"next"}`,
		"priority null":             `{"type":"user","message":{"role":"user","content":[{"type":"text","text":"x"}]},"priority":null}`,
		"message null":              `{"type":"user","message":null,"priority":"next"}`,
		"role null":                 `{"type":"user","message":{"role":null,"content":[{"type":"text","text":"x"}]},"priority":"next"}`,
		"content null":              `{"type":"user","message":{"role":"user","content":null},"priority":"next"}`,
		"block null":                `{"type":"user","message":{"role":"user","content":[null]},"priority":"next"}`,
		"block type null":           `{"type":"user","message":{"role":"user","content":[{"type":null,"text":"x"}]},"priority":"next"}`,
		"array":                     `[` + goodLine + `]`,
		"two objects on one line":   goodLine + goodLine,
		"bad utf-8":                 strings.Replace(goodLine, "also", "\xff\xfe", 1),
	}
	for name, l := range cases {
		if err := validInputLine(l); err == nil {
			t.Errorf("%s: accepted %q", name, l[:min(len(l), 120)])
		}
	}
}

type recorder struct {
	mu     sync.Mutex
	buf    bytes.Buffer
	closed chan struct{}
}

func (r *recorder) Write(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.buf.Write(p)
}
func (r *recorder) Close() error   { close(r.closed); return nil }
func (r *recorder) String() string { r.mu.Lock(); defer r.mu.Unlock(); return r.buf.String() }

var _ io.WriteCloser = (*recorder)(nil)

func TestStdinFeedClosedTurn(t *testing.T) {
	// a turn that did not ask for it: its text, then end of file, as before; an input line is refused
	f := newStdinFeed(false)
	r := &recorder{closed: make(chan struct{})}
	go f.run(r, "the question")
	<-r.closed
	if r.String() != "the question" {
		t.Fatalf("stdin %q", r.String())
	}
	if why := f.push(goodLine); why == "" {
		t.Fatal("an input line was taken by a turn that did not ask for it")
	}
}

func TestStdinFeedOpenTurn(t *testing.T) {
	f := newStdinFeed(true)
	r := &recorder{closed: make(chan struct{})}
	go f.run(r, "first\n")
	if why := f.push(goodLine); why != "" {
		t.Fatalf("refused: %s", why)
	}
	if why := f.push(`{"type":"control_request","request_id":"1","request":{"subtype":"interrupt"}}`); !strings.HasPrefix(why, "refused") {
		t.Fatalf("control_request: %q", why)
	}
	f.close()
	<-r.closed
	if r.String() != "first\n"+goodLine+"\n" {
		t.Fatalf("stdin %q", r.String())
	}
	if why := f.push(goodLine); why == "" {
		t.Fatal("a line after close-input was taken")
	}
	f.close() // twice: no panic
}

func TestStdinFeedQueueBound(t *testing.T) {
	// the engine reads nothing: at most maxInputQueue lines wait, the rest are refused (never an unbounded buffer)
	f := newStdinFeed(true)
	taken := 0
	for i := 0; i < maxInputQueue+5; i++ {
		if f.push(goodLine) == "" {
			taken++
		}
	}
	if taken != maxInputQueue {
		t.Fatalf("took %d", taken)
	}
}

// The status lists "input": a server keeps stdin open only with a launcher that says it knows the op (an older one
// ignores stdinOpen and never answers an input line).
func TestStatusAdvertisesInput(t *testing.T) {
	ops, _ := statusEvent()["ops"].([]string)
	for _, o := range ops {
		if o == "input" {
			return
		}
	}
	t.Fatalf("status ops %v", ops)
}
