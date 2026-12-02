package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// engineSet: app/engines/claude with two builds (from, to), current at `at`, and root/engines.json's switch for app
func engineSet(t *testing.T, f *fakeInstall, app string, done bool, result, at string) (from, to string) {
	t.Helper()
	rootOwner = os.Getuid()
	t.Cleanup(func() { rootOwner = 0 })
	dir := filepath.Join(f.app, "engines", "claude")
	put := func(body string) string {
		s := sha256.Sum256([]byte(body))
		h := hex.EncodeToString(s[:])[:12]
		if err := os.MkdirAll(filepath.Join(dir, h), 0o750); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, h, "claude"), []byte(body), 0o750); err != nil {
			t.Fatal(err)
		}
		return h
	}
	from, to = put("claude 2.1.333"), put("claude 2.1.340")
	cur := map[string]string{"from": from, "to": to}[at]
	os.Remove(filepath.Join(dir, "current"))
	if err := os.Symlink(cur, filepath.Join(dir, "current")); err != nil {
		t.Fatal(err)
	}
	rec := map[string]any{"format": 1, "engines": map[string]any{}, "switch": map[string]any{"app": app, "at": "x", "done": done, "result": result,
		"engines": map[string]any{"claude": map[string]any{"from": from, "fromVersion": "2.1.333", "to": to, "toVersion": "2.1.340", "lockSha256": strings.Repeat("a", 64)}}}}
	b, _ := json.Marshal(rec)
	root := filepath.Join(filepath.Dir(f.app), "root")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "engines.json"), b, 0o644); err != nil {
		t.Fatal(err)
	}
	return from, to
}

func engineCurrent(f *fakeInstall) string {
	t, _ := os.Readlink(filepath.Join(f.app, "engines", "claude", "current"))
	return t
}

// an engine root switched for the new version does not start in the turn sandbox: the version rolls back and the
// engine goes back with it; the history says both
func TestSwitchedEngineFailureRollsBackWithTheEngines(t *testing.T) {
	f := newFakeInstall(t)
	bootOS = "linux"
	f.version("1.0.0", f.healthyBody("1.0.0"))
	f.version("1.1.0", f.healthyBody("1.1.0"))
	from, _ := engineSet(t, f, "1.1.0", false, "", "to")
	startFakeLauncher(t, f, "engine:claude")
	f.updating("1.0.0", "1.1.0")
	stop := f.start()
	st := f.waitFor("roll-back", func(st appState) bool { return len(st.History) == 1 })
	stop()
	if got := results(st); got != "rolled_back:1.1.0->1.0.0" {
		t.Fatalf("history %s", got)
	}
	d := str(st.History[0].Detail)
	if !strings.Contains(d, "the AI engine claude: --version failed (exit status 1)") || !strings.Contains(d, "engines back to: claude 2.1.333") {
		t.Fatalf("detail %q", d)
	}
	if engineCurrent(f) != from {
		t.Fatalf("engine current %s, want %s", engineCurrent(f), from)
	}
}

// an engine this version did not switch fails (Codex, untouched by the update): kept, with a warning
func TestOtherEngineFailureKeepsTheVersion(t *testing.T) {
	f := newFakeInstall(t)
	bootOS = "linux"
	f.version("1.0.0", f.healthyBody("1.0.0"))
	f.version("1.1.0", f.healthyBody("1.1.0"))
	_, to := engineSet(t, f, "1.1.0", false, "", "to")
	startFakeLauncher(t, f, "engine:codex")
	f.updating("1.0.0", "1.1.0")
	stop := f.start()
	st := f.waitFor("ok", func(st appState) bool { return len(st.History) == 1 })
	stop()
	if got := results(st); got != "ok:1.0.0->1.1.0" {
		t.Fatalf("history %s (%s)", got, str(st.History[0].Detail))
	}
	if d := str(st.History[0].Detail); !strings.HasPrefix(d, engineHostDetail) || !strings.Contains(d, "codex: --version failed (exit status 1)") {
		t.Fatalf("detail %q", d)
	}
	if engineCurrent(f) != to {
		t.Fatal("engine moved")
	}
}

// the decision alone: only an engine root switched for v rolls back
func TestJudgeEngines(t *testing.T) {
	r := judgeEngines(engineResult{engineErrors: map[string]string{"claude": "x"}}, map[string]bool{"codex": true})
	if r.failed != "" || !r.hostProblem || !strings.Contains(r.skipped, "claude: x") {
		t.Fatalf("%+v", r)
	}
	if r := judgeEngines(engineResult{engineErrors: map[string]string{"claude": "x"}}, map[string]bool{"claude": true}); r.failed == "" {
		t.Fatalf("%+v", r)
	}
	// the answer budget: the launcher starts the bridge and the engines at once, 15 s each
	if engineAnswerWait < 45*time.Second {
		t.Fatalf("engineAnswerWait %v", engineAnswerWait)
	}
}

// where the links go before a start: the switch's version gets `to`, an older one `from` while its folder is kept (else
// the newer engine stays and the detail says so), a newer one leaves them; an aborted switch's own version gets `from`
func TestAlignEngines(t *testing.T) {
	f := newFakeInstall(t)
	from, to := engineSet(t, f, "1.1.0", true, "ok", "to")
	if d := alignEngines("1.1.0"); d != "" || engineCurrent(f) != to {
		t.Fatalf("%q %s", d, engineCurrent(f))
	}
	if d := alignEngines("1.0.0"); d != " (engines back to: claude 2.1.333)" || engineCurrent(f) != from {
		t.Fatalf("%q %s", d, engineCurrent(f))
	}
	if d := alignEngines("1.1.0"); d != " (engines to: claude 2.1.340)" || engineCurrent(f) != to {
		t.Fatalf("%q %s", d, engineCurrent(f))
	}
	if d := alignEngines("1.2.0"); d != "" || engineCurrent(f) != to {
		t.Fatalf("%q", d)
	}
	// the older folder was pruned: the newer engine stays, said
	os.RemoveAll(filepath.Join(f.app, "engines", "claude", from))
	if d := alignEngines("1.0.0"); !strings.Contains(d, "claude stays") || engineCurrent(f) != to {
		t.Fatalf("%q %s", d, engineCurrent(f))
	}
	// a program that is not the installed one (changed under its name) is never pointed at
	f2 := newFakeInstall(t)
	from2, to2 := engineSet(t, f2, "1.1.0", true, "aborted", "to")
	os.WriteFile(filepath.Join(f2.app, "engines", "claude", from2, "claude"), []byte("swapped"), 0o750)
	if d := alignEngines("1.1.0"); !strings.Contains(d, "not the one installed") || engineCurrent(f2) != to2 {
		t.Fatalf("%q %s", d, engineCurrent(f2))
	}
	// a record that is not root's is not followed
	os.WriteFile(filepath.Join(f2.app, "engines", "claude", from2, "claude"), []byte("claude 2.1.333"), 0o750)
	rootOwner = os.Getuid() + 1
	if d := alignEngines("1.0.0"); d != "" || engineCurrent(f2) != to2 {
		t.Fatalf("followed a record not root's: %q", d)
	}
}
