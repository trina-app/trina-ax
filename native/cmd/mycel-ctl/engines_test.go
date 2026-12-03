package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"mycel/native/internal/bundle"
)

// fakeELF: a 64-bit little-endian ELF executable header of this machine's arch (or another), with a PT_INTERP when
// interp is set, then payload. debug/elf reads it; nothing runs it (the tests' --version reads "version=x.y.z").
func fakeELF(arch, interp, payload string) []byte {
	machine := map[string]uint16{"amd64": 0x3e, "arm64": 0xb7, "riscv64": 0xf3}[arch]
	var b bytes.Buffer
	b.Write([]byte{0x7f, 'E', 'L', 'F', 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0})
	phnum := uint16(0)
	if interp != "" {
		phnum = 1
	}
	le := binary.LittleEndian
	for _, v := range []any{uint16(2), machine, uint32(1), uint64(0), uint64(64), uint64(0), uint32(0), uint16(64), uint16(56), phnum, uint16(64), uint16(0), uint16(0)} {
		_ = binary.Write(&b, le, v)
	}
	if interp != "" {
		n := uint64(len(interp) + 1)
		for _, v := range []any{uint32(3), uint32(4), uint64(120), uint64(0), uint64(0), n, n, uint64(1)} {
			_ = binary.Write(&b, le, v)
		}
		b.WriteString(interp)
		b.WriteByte(0)
	}
	b.WriteString(payload)
	return b.Bytes()
}

func sum256(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }

const glibcLoader = "/lib/ld-linux-aarch64.so.1"

// engineFix is an install with Claude Code (and maybe Codex) in app/engines, a local download server and the fakes an
// update needs for its engine steps.
type engineFix struct {
	t        *testing.T
	tb       *testBase
	srv      *httptest.Server
	mu       sync.Mutex
	files    map[string][]byte
	hits     map[string]int
	checkErr map[string]string // the launcher's engine check: engines that fail it
	// checkNone: the launcher's check starts no engine (an older launcher, a machine problem); checkDown: no answer
	checkNone, checkDown bool
	checks               int
	restarts             int
	order                []string // what happened, in order (wait, switch-app, flip ...)
	cache                string
}

func newEngineFix(t *testing.T, from string) *engineFix {
	return newEngineFixOn(t, newTestBase(t, from))
}

func newEngineFixOn(t *testing.T, tb *testBase) *engineFix {
	f := &engineFix{t: t, tb: tb, files: map[string][]byte{}, hits: map[string]int{}, checkErr: map[string]string{}}
	// the engine files get the test's own group: CI runs the tests as a user that may chown only to its own groups
	prevGroup := engineGroupOf
	engineGroupOf = func(string) (int, error) { return os.Getgid(), nil }
	t.Cleanup(func() { engineGroupOf = prevGroup })
	systemdRunDir = filepath.Join(t.TempDir(), "none")
	t.Cleanup(func() { systemdRunDir = "/run/systemd/system" })
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		b, ok := f.files[r.URL.Path]
		f.hits[r.URL.Path]++
		f.mu.Unlock()
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Write(b)
	}))
	t.Cleanup(f.srv.Close)
	prevURL, prevCache := engineDownloadURL, engineCacheDir
	engineDownloadURL = func(raw string) error {
		if strings.HasPrefix(raw, f.srv.URL+"/") {
			return nil
		}
		return engineURLAllowed(raw)
	}
	f.cache = filepath.Join(t.TempDir(), "cache")
	engineCacheDir = f.cache
	t.Cleanup(func() { engineDownloadURL, engineCacheDir = prevURL, prevCache })
	must(t, os.MkdirAll(filepath.Join(f.tb.base, "app/engines"), 0o750))
	return f
}

func (f *engineFix) base(p ...string) string {
	return filepath.Join(append([]string{f.tb.base}, p...)...)
}

// install puts a program at app/engines/<n>/<sha12>/<n> and points current at it; returns the sha12.
func (f *engineFix) install(n string, prog []byte) string {
	s := sum256(prog)[:12]
	must(f.t, os.MkdirAll(f.base("app/engines", n, s), 0o750))
	must(f.t, os.WriteFile(f.base("app/engines", n, s, n), prog, 0o750))
	_ = os.Remove(f.base("app/engines", n, "current"))
	must(f.t, os.Symlink(s, f.base("app/engines", n, "current")))
	return s
}

func (f *engineFix) current(n string) string {
	t, _ := os.Readlink(f.base("app/engines", n, "current"))
	return t
}

// serve publishes a file at /<name>/<file> and returns its lock entry for this arch
func (f *engineFix) serve(p string, b []byte) string {
	f.mu.Lock()
	f.files[p] = b
	f.mu.Unlock()
	return f.srv.URL + p
}

func lockJSON(entries map[string]map[string]any) string {
	m := map[string]any{"format": 1}
	for n, e := range entries {
		v := e["version"]
		ent := map[string]any{"version": v}
		a := map[string]any{}
		for k, x := range e {
			if k != "version" {
				a[k] = x
			}
		}
		ent["linux-"+runtime.GOARCH] = a
		m[n] = ent
	}
	b, _ := json.Marshal(m)
	return string(b)
}

func claudeEntry(url string, b []byte, v string) map[string]any {
	return map[string]any{"version": v, "url": url, "sha256": sum256(b), "size": len(b)}
}

func (f *engineFix) writeRootLock(lock string) {
	must(f.t, os.WriteFile(f.base("root", enginesLockFile), []byte(lock), 0o644))
}

func (f *engineFix) record() *enginesRecord {
	e := newEnv()
	e.base = f.tb.base
	return readEnginesRecord(e)
}

func (f *engineFix) writeRecord(r *enginesRecord) {
	e := newEnv()
	e.base = f.tb.base
	must(f.t, writeEnginesRecord(e, r))
}

func (f *engineFix) note(s string) {
	f.mu.Lock()
	f.order = append(f.order, s)
	f.mu.Unlock()
}

// hooks: the app switch (onSwitch), the engine's --version (the "version=" in the program), the launcher's check
func (f *engineFix) hooks(onSwitch func(v string), mod func(u *updater)) {
	tb := f.tb
	updateTestHook = func(u *updater) {
		u.liveTurns = func() (int, error) { f.note("wait"); return 0, nil }
		u.runAsSrv = func(args []string, _ []string) (string, error) {
			if args[0] != "switch" {
				return "", fmt.Errorf("unexpected %v", args)
			}
			f.note("switch-app " + f.current("claude"))
			if onSwitch != nil {
				onSwitch(args[1])
			} else {
				os.Remove(filepath.Join(tb.base, "app/current"))
				os.Symlink("versions/"+args[1], filepath.Join(tb.base, "app/current"))
				tb.health.Store(args[1])
			}
			return "", nil
		}
		u.restartSrv = func() error { return nil }
		u.prepareLauncher = func(string) {}
		u.healthTimeout = 3 * time.Second
		u.engineVersion = func(p string) (string, error) {
			b, err := os.ReadFile(p)
			if err != nil {
				return "", err
			}
			m := regexp.MustCompile(`version=([0-9.]+)`).FindSubmatch(b)
			if m == nil {
				return "", stepError{"version", errors.New("--version as the engine account failed (exit status 1)")}
			}
			return string(m[1]), nil
		}
		u.launcherEngineCheck = func() (map[string]string, []string, error) {
			f.mu.Lock()
			defer f.mu.Unlock()
			f.checks++
			if f.checkDown {
				return nil, nil, errors.New("no answer (exit status 1)")
			}
			out := map[string]string{}
			for k, v := range f.checkErr {
				out[k] = v
			}
			if f.checkNone {
				return out, nil, nil
			}
			return out, []string{"claude", "codex"}, nil
		}
		u.restartLauncher = func() error { f.mu.Lock(); f.restarts++; f.mu.Unlock(); return nil }
		if mod != nil {
			mod(u)
		}
	}
	f.t.Cleanup(func() { updateTestHook = nil })
}

// bundleWith: a signed bundle of v whose root/ carries the lock (and a Codex catalog)
func bundleWith(t *testing.T, v string, priv ed25519.PrivateKey, lock string) string {
	dir := filepath.Join(t.TempDir(), v)
	files := map[string]string{"bin/bun": "bun " + v, "server/src/main.js": "main", "root/mycel-launcher": "launcher " + v, "root/mycel-ctl": "ctl",
		"engines.lock.json": lock, "root/engines.lock.json": lock, "root/codex.model_catalog.json": `{"models":[]}`}
	for p, c := range files {
		must(t, os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755))
		mode := os.FileMode(0o644)
		if strings.HasPrefix(p, "bin/") || p == "root/mycel-launcher" || p == "root/mycel-ctl" {
			mode = 0o755
		}
		must(t, os.WriteFile(filepath.Join(dir, p), []byte(c), mode))
	}
	must(t, bundle.WriteManifest(dir, v, priv))
	return dir
}

func archiveOf(t *testing.T, dir, v string) string {
	a := filepath.Join(t.TempDir(), v+"-linux-"+runtime.GOARCH+".tar.zst")
	mkArchive(t, dir, a, nil)
	return a
}

func newKey(t *testing.T) (ed25519.PrivateKey, string) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	return priv, base64.StdEncoding.EncodeToString(pub)
}

func (f *engineFix) update(args ...string) (int, UpdateResult, string) {
	code, out, errs := f.tb.ctl("", append([]string{"update", "--json"}, args...)...)
	var r UpdateResult
	if err := json.Unmarshal([]byte(out), &r); err != nil {
		f.t.Fatalf("update output: %v\n%s\n%s", err, out, errs)
	}
	return code, r, errs
}

func stepOfEngine(r UpdateResult, n string) EngineStep {
	for _, s := range r.Engines {
		if s.Engine == n {
			return s
		}
	}
	return EngineStep{}
}

// an app update whose kit moves the Claude Code pin: the new engine is placed while the server runs, switched at the
// quiet moment right before the app's switch, recorded; the journal says each step
func TestEnginesFollowTheKitOnAppUpdate(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	old := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", old)
	f.writeRootLock(lockJSON(map[string]map[string]any{"claude": claudeEntry("https://downloads.claude.ai/claude-code-releases/2.1.333/linux-x64/claude", old, "2.1.333")}))
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(old), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	u := f.serve("/claude-code-releases/2.1.340/linux-x64/claude", nb)
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": claudeEntry(u, nb, "2.1.340")})), "0.2.0")
	f.hooks(nil, nil)
	code, r, errs := f.update("--bundle", arch, "--pubkey", k)
	newSha := sum256(nb)[:12]
	if code != 0 || r.Result != "ok" || !r.AppUpdated {
		t.Fatalf("%d %+v %s", code, r, errs)
	}
	if f.current("claude") != newSha {
		t.Fatalf("current %s, want %s", f.current("claude"), newSha)
	}
	// switched after the last wait for answers and before the app's switch
	joined := strings.Join(f.order, ",")
	if !strings.Contains(joined, "wait,switch-app "+newSha) {
		t.Fatalf("order: %s", joined)
	}
	if st, err := os.Stat(f.base("app/engines/claude", newSha, "claude")); err != nil || st.Mode().Perm() != 0o750 {
		t.Fatalf("placed program: %v %v", st, err)
	}
	rec := f.record()
	if e := rec.Engines["claude"]; e.Version != "2.1.340" || e.Sha12 != newSha || e.Source != "lock" || rec.Switch == nil || !rec.Switch.Done || rec.Switch.Result != "ok" || rec.Switch.Engines["claude"].From != oldSha {
		t.Fatalf("record %+v %+v", rec.Engines, rec.Switch)
	}
	if s := stepOfEngine(r, "claude"); s.Step != "switch" || s.Result != "ok" || s.From != "2.1.333" || s.To != "2.1.340" {
		t.Fatalf("step %+v", s)
	}
	if !strings.Contains(errs, "engine claude: 2.1.333 -> 2.1.340: version ready (download)") || !strings.Contains(errs, "engine claude: 2.1.333 -> 2.1.340: switch switched") {
		t.Fatalf("journal: %s", errs)
	}
	last := f.tb.file("root/update-last.json")
	if !strings.Contains(last, `"engines":[{"engine":"claude"`) {
		t.Fatalf("update-last: %s", last)
	}
	// the root lock came with the root files; the same pin again does nothing (no download)
	hits := f.hits["/claude-code-releases/2.1.340/linux-x64/claude"]
	f.tb.health.Store("0.2.0")
	code, r, _ = f.update("--bundle", arch, "--pubkey", k)
	if code != 0 || stepOfEngine(r, "claude").Result != "none" || f.hits["/claude-code-releases/2.1.340/linux-x64/claude"] != hits {
		t.Fatalf("second run %d %+v hits %d", code, r.Engines, f.hits["/claude-code-releases/2.1.340/linux-x64/claude"])
	}
	// the same interpreter: the launcher is not restarted a second time
	if f.restarts != 0 {
		t.Fatalf("launcher restarted %d times", f.restarts)
	}
}

// what fails before the switch changes nothing: bad hash, bad size, another arch, --version not the pin. The app update
// goes on; root/engines.json keeps the failure for the hold and the warning.
func TestEngineFailuresSwitchNothing(t *testing.T) {
	cases := []struct {
		name, step string
		serve      func(nb []byte) []byte
		lockSize   func(nb []byte) int
		prog       []byte
	}{
		{name: "sha256", step: "verify", serve: func(nb []byte) []byte { c := append([]byte{}, nb...); c[len(c)-1] ^= 1; return c }},
		{name: "size", step: "verify", lockSize: func(nb []byte) int { return len(nb) - 1 }},
		{name: "arch", step: "verify", prog: fakeELF("riscv64", "", "version=2.1.340")},
		{name: "version", step: "version", prog: fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.339")},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newEngineFix(t, "0.1.0")
			old := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
			oldSha := f.install("claude", old)
			f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(old), Source: "lock"}}})
			nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
			if c.prog != nil {
				nb = c.prog
			}
			served := nb
			if c.serve != nil {
				served = c.serve(nb)
			}
			ent := claudeEntry(f.serve("/c/claude", served), nb, "2.1.340")
			if c.lockSize != nil {
				ent["size"] = c.lockSize(nb)
			}
			priv, k := newKey(t)
			arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": ent})), "0.2.0")
			f.hooks(nil, nil)
			code, r, errs := f.update("--bundle", arch, "--pubkey", k)
			if code != 0 || r.Result != "ok" || !r.AppUpdated {
				t.Fatalf("the app update must go on: %d %+v %s", code, r, errs)
			}
			if f.current("claude") != oldSha {
				t.Fatal("switched")
			}
			s := stepOfEngine(r, "claude")
			if s.Result != "failed" || s.Step != c.step {
				t.Fatalf("step %+v", s)
			}
			rec := f.record()
			if fl, ok := rec.Failed["claude"]; !ok || fl.Step != c.step || fl.Version != "2.1.340" || rec.Engines["claude"].Sha12 != oldSha {
				t.Fatalf("record %+v", rec)
			}
		})
	}
}

// the update timer leaves a failed pin for engineRetryHold; an administrator's run tries at once
func TestEngineRetryHold(t *testing.T) {
	f := newEngineFix(t, "0.2.0")
	old := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", old)
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	f.writeRootLock(lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")}))
	must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.2.0\n"), 0o644))
	now := time.Now().UTC()
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(old), Source: "lock"}},
		Failed: map[string]engineFailure{"claude": {At: now.Format(time.RFC3339), LockSha256: sum256(nb), Step: "download", Until: now.Add(time.Hour).Format(time.RFC3339)}}})
	e := newEnv()
	e.base = f.tb.base
	in, err := loadInstall(e)
	must(t, err)
	u := &updater{e: e, in: in, arch: runtime.GOARCH, res: &UpdateResult{}, scheduled: true}
	if u.enginesBehind() {
		t.Fatal("the timer does not retry a held pin")
	}
	u.scheduled = false
	if !u.enginesBehind() {
		t.Fatal("an administrator's run retries at once")
	}
	// app and root files disagree (an app roll-back): no catch-up, it would undo the roll-back
	must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.3.0\n"), 0o644))
	if u.enginesBehind() {
		t.Fatal("caught up while the app runs an older version than the root files")
	}
}

// the server's prune takes the placed folder between the placement and the switch: it is placed again from root's
// verified copy and the switch goes on
func TestEngineSwitchPlacesAgainAfterAPrune(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	old := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", old)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(old), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, "/lib/ld-musl-aarch64.so.1", "version=2.1.340")
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})), "0.2.0")
	newSha := sum256(nb)[:12]
	pruned := false
	f.hooks(nil, func(u *updater) {
		inner := u.liveTurns
		u.liveTurns = func() (int, error) {
			if !pruned && fileExists(f.base("app/engines/claude", newSha, "claude")) {
				pruned = true
				os.RemoveAll(f.base("app/engines/claude", newSha))
			}
			return inner()
		}
	})
	code, r, errs := f.update("--bundle", arch, "--pubkey", k)
	if code != 0 || !pruned || f.current("claude") != newSha || !fileExists(f.base("app/engines/claude", newSha, "claude")) {
		t.Fatalf("%d pruned %v current %s %+v %s", code, pruned, f.current("claude"), r.Engines, errs)
	}
	// another program loader: the launcher restarts a second time (it reads the loader once when it starts)
	if f.restarts != 1 {
		t.Fatalf("launcher restarts %d", f.restarts)
	}
}

// a folder of app/engines swapped for a link by the server account is never followed
func TestEnginePlantedLinkIsRefused(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	old := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	f.install("claude", old)
	outside := t.TempDir()
	must(t, os.Rename(f.base("app/engines/claude"), filepath.Join(outside, "claude")))
	must(t, os.Symlink(filepath.Join(outside, "claude"), f.base("app/engines/claude")))
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})), "0.2.0")
	f.hooks(nil, nil)
	code, r, _ := f.update("--bundle", arch, "--pubkey", k)
	if code != 0 || stepOfEngine(r, "claude").Result != "failed" {
		t.Fatalf("%d %+v", code, r.Engines)
	}
	if ents, _ := os.ReadDir(filepath.Join(outside, "claude")); len(ents) != 2 {
		t.Fatalf("written through the link: %v", ents)
	}
}

// the app's switch command fails: the engines go back at once
func TestEngineSwitchFailsLinksBack(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	old := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", old)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(old), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})), "0.2.0")
	f.hooks(nil, func(u *updater) {
		u.runAsSrv = func(args []string, _ []string) (string, error) { return "refused", errors.New("exit status 1") }
	})
	code, r, _ := f.update("--bundle", arch, "--pubkey", k)
	if code == 0 || f.current("claude") != oldSha {
		t.Fatalf("%d current %s", code, f.current("claude"))
	}
	if rec := f.record(); rec.Switch == nil || !rec.Switch.Done || rec.Switch.Result != "aborted" || rec.Engines["claude"].Sha12 != oldSha {
		t.Fatalf("record %+v", rec.Switch)
	}
	if s := stepOfEngine(r, "claude"); s.Result != "rolled_back" {
		t.Fatalf("%+v", s)
	}
}

// the bootstrap rolls the app back (and puts the links back itself): mycel-ctl records it and flips nothing
func TestEngineRollBackIsRecorded(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	old := rollbackGrace
	rollbackGrace = time.Second
	t.Cleanup(func() { rollbackGrace = old })
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})), "0.2.0")
	f.hooks(func(v string) {
		// the bootstrap: the new version fails, app/current and the engine go back
		f.tb.writeState(`{"format":1,"current":"0.1.0","previous":null,"pending":null,"history":[{"at":"x","from":"0.2.0","to":"0.1.0","result":"rolled_back","detail":"not healthy within 2m0s"}]}`)
		os.Remove(f.base("app/engines/claude/current"))
		os.Symlink(oldSha, f.base("app/engines/claude/current"))
	}, nil)
	code, r, errs := f.update("--bundle", arch, "--pubkey", k)
	if r.Result != "rolled_back" || code != 10 {
		t.Fatalf("%d %+v %s", code, r, errs)
	}
	rec := f.record()
	if rec.Switch == nil || rec.Switch.Result != "rolled_back" || rec.Failed["claude"].Step != "rolled_back" || rec.Engines["claude"].Sha12 != oldSha {
		t.Fatalf("record %+v %+v", rec.Switch, rec.Failed)
	}
	if s := stepOfEngine(r, "claude"); s.Result != "rolled_back" {
		t.Fatalf("%+v", s)
	}
}

// a run killed between the flip and the app's end: the next run puts the links back (the app does not run the
// switch's version)
func TestEngineReconcileUnfinishedSwitch(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	newSha := f.install("claude", nb) // current -> new
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}},
		Switch: &engineSwitch{App: "0.2.0", At: "x", Engines: map[string]switchStep{"claude": {From: oldSha, FromVersion: "2.1.333", To: newSha, ToVersion: "2.1.340", LockSha256: sum256(nb)}}}})
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.1.0", priv, "{}"), "0.1.0")
	f.hooks(nil, nil)
	f.tb.ctl("", "update", "--bundle", arch, "--pubkey", k)
	if f.current("claude") != oldSha {
		t.Fatalf("current %s", f.current("claude"))
	}
	if rec := f.record(); rec.Switch == nil || !rec.Switch.Done || rec.Switch.Result != "aborted" {
		t.Fatalf("%+v", rec.Switch)
	}
}

// catch-up: the app runs the root files' version, the root lock moved (the first update with this code ran the older
// mycel-ctl). The engine switches at a quiet moment; the launcher's check fails for it: back at once, recorded.
func TestEngineCatchUpAndItsRollBack(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(fmt.Sprint("check fails ", fail), func(t *testing.T) {
			f := newEngineFix(t, "0.2.0")
			prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
			oldSha := f.install("claude", prog)
			must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.2.0\n"), 0o644))
			f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
			nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
			lock := lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})
			f.writeRootLock(lock)
			if fail {
				f.checkErr["claude"] = "--version did not end within 15s"
			}
			priv, k := newKey(t)
			// the same version again (an administrator's run with the kit): only the engines catch up
			arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lock), "0.2.0")
			f.hooks(nil, nil)
			code, r, errs := f.update("--bundle", arch, "--pubkey", k)
			if code != 0 {
				t.Fatalf("%d %+v %s", code, r, errs)
			}
			rec := f.record()
			if fail {
				if rec.Switch == nil || f.current("claude") != oldSha || rec.Switch.Result != "rolled_back" || rec.Failed["claude"].Step != "rolled_back" || stepOfEngine(r, "claude").Result != "rolled_back" {
					t.Fatalf("current %s %+v %+v", f.current("claude"), rec.Switch, r.Engines)
				}
				return
			}
			if rec.Switch == nil || f.current("claude") != sum256(nb)[:12] || rec.Engines["claude"].Version != "2.1.340" || rec.Switch.App != "0.2.0" {
				t.Fatalf("current %s %+v", f.current("claude"), rec)
			}
			if last := f.tb.file("root/update-last.json"); !strings.Contains(last, `"result":"installed"`) || !strings.Contains(last, "claude 2.1.333 to 2.1.340") {
				t.Fatalf("update-last: %s", last)
			}
		})
	}
}

// an engine from the person's own file stays on a self-install; an install without a record is adopted: the
// pinned program (its sha256 is the lock's) follows, anything else is the person's (a hosted server: always the pin's)
func TestEngineOwnFileAndAdoption(t *testing.T) {
	for _, c := range []struct {
		name     string
		pinned   bool
		hosted   bool
		record   bool
		wantStep string
	}{
		{name: "own file kept", record: true, wantStep: "skipped"},
		{name: "adopted: the pinned build", pinned: true, wantStep: "ok"},
		{name: "adopted: another build is the person's", wantStep: "skipped"},
		{name: "hosted: always the pin", hosted: true, wantStep: "ok"},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newEngineFix(t, "0.1.0")
			if c.hosted {
				var in map[string]any
				must(t, json.Unmarshal([]byte(f.tb.file("root/install.json")), &in))
				in["hosted"] = true
				b, _ := json.Marshal(in)
				must(t, os.WriteFile(f.base("root/install.json"), b, 0o644))
			}
			prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333 own")
			if c.pinned {
				prog = fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
			}
			oldSha := f.install("claude", prog)
			pinned := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
			f.writeRootLock(lockJSON(map[string]map[string]any{"claude": claudeEntry("https://downloads.claude.ai/claude-code-releases/2.1.333/linux-x64/claude", pinned, "2.1.333")}))
			if c.record {
				f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, Source: "file"}}})
			}
			nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
			priv, k := newKey(t)
			arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})), "0.2.0")
			f.hooks(nil, nil)
			code, r, errs := f.update("--bundle", arch, "--pubkey", k)
			if code != 0 {
				t.Fatalf("%d %s", code, errs)
			}
			s := stepOfEngine(r, "claude")
			if s.Result != c.wantStep {
				t.Fatalf("%+v", r.Engines)
			}
			if c.wantStep == "skipped" && (f.current("claude") != oldSha || s.Source != "file" || !strings.Contains(s.Reason, "your own file")) {
				t.Fatalf("own file replaced: %s %+v", f.current("claude"), s)
			}
		})
	}
}

// Codex: the archive's sha256 is the lock's, the program is unpacked (only the member, a regular file); the record
// keeps the program's sha12; the cache holds the lock's download as published (the archive); the catalog comes along
func TestCodexFromArchiveAndCache(t *testing.T) {
	mk := func(member string, body []byte, link bool) []byte {
		var buf bytes.Buffer
		gz := gzip.NewWriter(&buf)
		tw := tar.NewWriter(gz)
		if link {
			tw.WriteHeader(&tar.Header{Name: member, Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"})
		} else {
			tw.WriteHeader(&tar.Header{Name: member, Typeflag: tar.TypeReg, Size: int64(len(body)), Mode: 0o755})
			tw.Write(body)
		}
		tw.Close()
		gz.Close()
		return buf.Bytes()
	}
	member := "codex-aarch64-unknown-linux-musl"
	for _, c := range []struct {
		name, want string
		link       bool
		missing    bool
		fromCache  bool
	}{
		{name: "download", want: "ok"},
		{name: "cache", want: "ok", fromCache: true},
		{name: "member is a link", want: "failed", link: true},
		{name: "member missing", want: "failed", missing: true},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newEngineFix(t, "0.1.0")
			var in map[string]any
			must(t, json.Unmarshal([]byte(f.tb.file("root/install.json")), &in))
			in["engines"] = []string{"codex"}
			b, _ := json.Marshal(in)
			must(t, os.WriteFile(f.base("root/install.json"), b, 0o644))
			oldProg := fakeELF(runtime.GOARCH, "", "version=0.163.0")
			oldSha := f.install("codex", oldProg)
			f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"codex": {Version: "0.163.0", Sha12: oldSha, LockSha256: strings.Repeat("a", 64), Source: "lock"}}})
			prog := fakeELF(runtime.GOARCH, "", "version=0.172.0")
			name := member
			if c.missing {
				name = "something-else"
			}
			tgz := mk(name, prog, c.link)
			p := "/openai/codex/releases/download/rust-v0.172.0/codex.tar.gz"
			url := f.serve(p, tgz)
			if c.fromCache {
				url = "https://github.com" + p
				d := filepath.Join(f.cache, "codex", sum256(tgz)[:12])
				must(t, os.MkdirAll(d, 0o755))
				must(t, os.WriteFile(filepath.Join(d, "codex.tar.gz"), tgz, 0o644))
			}
			lock := lockJSON(map[string]map[string]any{"codex": {"version": "0.172.0", "url": url, "sha256": sum256(tgz), "size": len(tgz), "member": member}})
			priv, k := newKey(t)
			arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lock), "0.2.0")
			f.hooks(nil, nil)
			code, r, errs := f.update("--bundle", arch, "--pubkey", k)
			if code != 0 {
				t.Fatalf("%d %s", code, errs)
			}
			s := stepOfEngine(r, "codex")
			if s.Result != c.want {
				t.Fatalf("%+v %s", r.Engines, errs)
			}
			if c.want != "ok" {
				if f.current("codex") != oldSha {
					t.Fatal("switched")
				}
				return
			}
			want := sum256(prog)[:12]
			if f.current("codex") != want || f.record().Engines["codex"].Sha12 != want || f.record().Engines["codex"].LockSha256 != sum256(tgz) {
				t.Fatalf("current %s record %+v", f.current("codex"), f.record().Engines)
			}
			if !fileExists(f.base("app/engines/codex", want, "model_catalog.json")) {
				t.Fatal("no model catalog next to Codex")
			}
			if c.fromCache && (s.Source != "cache" || f.hits[p] != 0) {
				t.Fatalf("not from the cache: %+v hits %d", s, f.hits[p])
			}
		})
	}
}

// a root from before engine updates (no root/engines.lock.json) and a bundle without the root copy: nothing happens,
// nothing is said
func TestEnginesWithoutALockAreANoOp(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	priv, k := newKey(t)
	dir := signedBundle(t, "0.2.0", priv, "launcher 0.2.0")
	arch := archiveOf(t, dir, "0.2.0")
	f.hooks(nil, nil)
	code, r, errs := f.update("--bundle", arch, "--pubkey", k)
	if code != 0 || len(r.Engines) != 0 || f.current("claude") != oldSha || strings.Contains(errs, "engine ") {
		t.Fatalf("%d %+v %s", code, r.Engines, errs)
	}
	if fileExists(f.base("root", enginesRecordFile)) {
		t.Fatal("a record was written")
	}
}

// an unsigned bundle (with an engine lock) only on an install that allows unsigned versions
func TestUnsignedBundleOnlyWithAllowUnsigned(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	arch := archiveOf(t, bundleWith(t, "0.2.0", nil, lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})), "0.2.0")
	f.hooks(nil, nil)
	code, r, _ := f.update("--bundle", arch)
	if code != 20 || r.Result != "verify_failed" || f.current("claude") != oldSha || f.hits["/c/claude"] != 0 {
		t.Fatalf("unsigned taken: %d %+v", code, r)
	}
	var in map[string]any
	must(t, json.Unmarshal([]byte(f.tb.file("root/install.json")), &in))
	in["allowUnsigned"] = true
	b, _ := json.Marshal(in)
	must(t, os.WriteFile(f.base("root/install.json"), b, 0o644))
	code, r, errs := f.update("--bundle", arch)
	if code != 0 || f.current("claude") != sum256(nb)[:12] {
		t.Fatalf("%d %+v %s", code, r, errs)
	}
}

func TestEngineURLAllowlist(t *testing.T) {
	for _, ok := range []string{
		"https://downloads.claude.ai/claude-code-releases/2.1.333/linux-x64/claude",
		"https://github.com/openai/codex/releases/download/rust-v0.163.0/codex-x86_64-unknown-linux-musl.tar.gz",
	} {
		if err := engineURLAllowed(ok); err != nil {
			t.Errorf("%s: %v", ok, err)
		}
	}
	for _, bad := range []string{
		"http://downloads.claude.ai/claude-code-releases/2.1.333/linux-x64/claude",
		"https://evil.example/claude",
		"https://downloads.claude.ai.evil.example/claude-code-releases/x",
		"https://github.com/someone/codex/releases/download/x.tar.gz",
		"https://github.com/openai/codex/releases/../../../evil/x",
		"https://user:pass@downloads.claude.ai/claude-code-releases/x",
		"https://downloads.claude.ai:8443/claude-code-releases/x",
		"https://downloads.claude.ai/claude-code-releases/x?token=1",
		"https://objects.githubusercontent.com/x",
		"file:///etc/passwd",
	} {
		if err := engineURLAllowed(bad); err == nil {
			t.Errorf("%s allowed", bad)
		}
	}
}

// planted tokens, a user:pass@ proxy address and engine output never reach a reason, the records or the journal
func TestEngineReasonsCarryNoSecrets(t *testing.T) {
	planted := []string{"sk-ant-planted", "tok3n", "s3cret", "ENGINE-STDERR"}
	r := netReason(&url.Error{Op: "Get", URL: "https://downloads.claude.ai/x?token=tok3n", Err: errors.New("proxyconnect tcp: http://admin:s3cret@proxy.local:3128 refused; sk-ant-planted")})
	if s := scrubReason("download https://u:s3cret@h/x?token=tok3n failed") + r; strings.Contains(s, "s3cret") || strings.Contains(s, "tok3n") {
		t.Fatalf("scrub: %s", s)
	}
	f := newEngineFix(t, "0.1.0")
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
	// a lock address with a token (refused before anything is fetched), and Codex whose --version prints secrets on
	// stderr and fails
	var in map[string]any
	must(t, json.Unmarshal([]byte(f.tb.file("root/install.json")), &in))
	in["engines"] = []string{"claude", "codex"}
	b, _ := json.Marshal(in)
	must(t, os.WriteFile(f.base("root/install.json"), b, 0o644))
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	cx := fakeELF(runtime.GOARCH, "", "ENGINE-STDERR sk-ant-planted")
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	tw.WriteHeader(&tar.Header{Name: "codex-x", Typeflag: tar.TypeReg, Size: int64(len(cx)), Mode: 0o755})
	tw.Write(cx)
	tw.Close()
	gz.Close()
	lock := lockJSON(map[string]map[string]any{
		"claude": claudeEntry("https://downloads.claude.ai/claude-code-releases/2.1.340/linux-x64/claude?token=tok3n", nb, "2.1.340"),
		"codex":  {"version": "0.172.0", "url": f.serve("/codex.tar.gz", buf.Bytes()), "sha256": sum256(buf.Bytes()), "size": buf.Len(), "member": "codex-x"},
	})
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lock), "0.2.0")
	t.Setenv("HTTPS_PROXY", "http://admin:s3cret@127.0.0.1:1")
	f.hooks(nil, nil)
	code, out, errs := f.tb.ctl("", "update", "--json", "--bundle", arch, "--pubkey", k)
	if code != 0 {
		t.Fatalf("%d %s %s", code, out, errs)
	}
	all := out + errs + f.tb.file("root/update-last.json") + f.tb.file("root/"+enginesRecordFile)
	for _, p := range planted {
		if strings.Contains(all, p) {
			t.Fatalf("%q leaked:\n%s", p, all)
		}
	}
	if !strings.Contains(all, `"step":"version"`) || !strings.Contains(all, "engine address refused") {
		t.Fatalf("the failures are not said: %s", all)
	}
}

// the update timer's run when the release already runs: the gate finds nothing for root to install, but an engine is
// behind the root lock, so the run catches it up at a quiet moment inside the window
func TestScheduledRunCatchesTheEnginesUp(t *testing.T) {
	feed := newFeedServer(t)
	feed.channel("0.2.18", true)
	tb := schedBase(t, feed)
	f := newEngineFixOn(t, tb)
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	f.writeRootLock(lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")}))
	r := &schedRun{clock: at("2026-11-01T18:10:00Z"), window: "03:00-05:00", zone: "Asia/Seoul"}
	scheduledHooks(t, tb, r)
	sched := updateTestHook
	f.hooks(nil, nil)
	eng := updateTestHook
	updateTestHook = func(u *updater) {
		sched(u)
		lt, rs := u.liveTurns, u.runAsSrv
		eng(u)
		u.liveTurns, u.runAsSrv, u.e.now, u.sleep = lt, rs, r.clock.now, r.clock.sleep
	}
	code, res := tb.scheduled(t, feed)
	if code != 0 || f.current("claude") != sum256(nb)[:12] || stepOfEngine(res, "claude").Result != "ok" || !strings.HasPrefix(res.Detail, "already at 0.2.18") {
		t.Fatalf("%d %+v current %s", code, res, f.current("claude"))
	}
	// the next check: nothing behind, so nothing to do (no download)
	hits := f.hits["/c/claude"]
	if code, res := tb.scheduled(t, feed); code != 0 || len(res.Engines) != 0 || f.hits["/c/claude"] != hits {
		t.Fatalf("second check %d %+v", code, res)
	}
}

// review of #988, 2: an app ahead of the root files (an app-only release after them) still catches up; an app behind
// them (a roll-back of the app) does not
func TestCatchUpWhenTheAppIsAheadOfRoot(t *testing.T) {
	f := newEngineFix(t, "0.3.0")
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	f.writeRootLock(lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")}))
	e := newEnv()
	e.base = f.tb.base
	in, err := loadInstall(e)
	must(t, err)
	u := &updater{e: e, in: in, arch: runtime.GOARCH, res: &UpdateResult{}}
	must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.2.0\n"), 0o644))
	if !u.catchUpAllowed() || !u.enginesBehind() {
		t.Fatal("an app ahead of the root files does not catch up")
	}
	must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.4.0\n"), 0o644))
	if u.catchUpAllowed() || u.enginesBehind() {
		t.Fatal("an app behind the root files caught up")
	}
	// review 8: a look never makes a folder (Codex is not installed here)
	in.Engines = []string{"claude", "codex"}
	must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.3.0\n"), 0o644))
	u.enginesBehind()
	if fileExists(f.base("app/engines/codex")) {
		t.Fatal("enginesBehind made app/engines/codex")
	}
}

// review 3: a switch left unsettled whose app has gone on (a later update) stays; one whose app was rolled back goes back
func TestReconcileKeepsEnginesWhenTheAppMovedOn(t *testing.T) {
	for _, c := range []struct {
		name, current, state string
		wantBack             bool
	}{
		{name: "app newer than the switch", current: "0.3.0"},
		{name: "app older than the switch", current: "0.1.0", wantBack: true},
		{name: "app at the switch, rolled back from it per history", current: "0.2.0", wantBack: true,
			state: `{"format":1,"current":"0.2.0","pending":null,"history":[{"at":"x","from":"0.2.0","to":"0.1.0","result":"rolled_back","detail":"x"}]}`},
		{name: "app at the switch, kept", current: "0.2.0", state: `{"format":1,"current":"0.2.0","pending":null,"history":[{"at":"x","from":"0.1.0","to":"0.2.0","result":"ok"}]}`},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newEngineFix(t, c.current)
			prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
			oldSha := f.install("claude", prog)
			nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
			newSha := f.install("claude", nb)
			if c.state != "" {
				f.tb.writeState(c.state)
			}
			f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}},
				Switch: &engineSwitch{App: "0.2.0", At: "x", Engines: map[string]switchStep{"claude": {From: oldSha, FromVersion: "2.1.333", To: newSha, ToVersion: "2.1.340", LockSha256: sum256(nb)}}}})
			e := newEnv()
			e.base = f.tb.base
			in, err := loadInstall(e)
			must(t, err)
			var errb bytes.Buffer
			e.stderr = &errb
			u := &updater{e: e, in: in, arch: runtime.GOARCH, res: &UpdateResult{}}
			u.engineReconcile()
			rec := f.record()
			want, wantRes := newSha, "ok"
			if c.wantBack {
				want, wantRes = oldSha, "aborted"
			}
			if rec.Switch == nil || !rec.Switch.Done || rec.Switch.Result != wantRes || f.current("claude") != want {
				t.Fatalf("current %s %+v", f.current("claude"), rec.Switch)
			}
			// a killed run is no engine failure: no retry hold
			if len(rec.Failed) != 0 {
				t.Fatalf("held: %+v", rec.Failed)
			}
		})
	}
}

// review 4: a catch-up whose launcher check does not start the engines (no answer, or a launcher that ran none)
// puts them back without a hold; an unchecked catch-up switch a killed run left is checked at the next run
func TestCatchUpNeedsTheLauncherCheck(t *testing.T) {
	for _, mode := range []string{"down", "none"} {
		t.Run(mode, func(t *testing.T) {
			f := newEngineFix(t, "0.2.0")
			prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
			oldSha := f.install("claude", prog)
			must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.2.0\n"), 0o644))
			f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
			nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
			lock := lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})
			f.writeRootLock(lock)
			f.checkDown, f.checkNone = mode == "down", mode == "none"
			priv, k := newKey(t)
			arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lock), "0.2.0")
			f.hooks(nil, nil)
			code, r, errs := f.update("--bundle", arch, "--pubkey", k)
			rec := f.record()
			if code != 0 || f.current("claude") != oldSha || rec.Switch == nil || rec.Switch.Result != "aborted" || len(rec.Failed) != 0 || stepOfEngine(r, "claude").Result != "rolled_back" {
				t.Fatalf("%d current %s %+v %+v %s", code, f.current("claude"), rec.Switch, rec.Failed, errs)
			}
		})
	}
	// a killed run: the catch-up switch is unsettled; the next run checks it (passes: kept; fails: back)
	for _, fail := range []bool{false, true} {
		f := newEngineFix(t, "0.2.0")
		prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
		oldSha := f.install("claude", prog)
		nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
		newSha := f.install("claude", nb)
		f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, Source: "lock"}},
			Switch: &engineSwitch{App: "0.2.0", At: "x", CatchUp: true, Engines: map[string]switchStep{"claude": {From: oldSha, To: newSha, ToVersion: "2.1.340", LockSha256: sum256(nb)}}}})
		if fail {
			f.checkErr["claude"] = "--version failed (exit status 1)"
		}
		f.hooks(nil, nil)
		e := newEnv()
		e.base = f.tb.base
		in, err := loadInstall(e)
		must(t, err)
		e.stderr = &bytes.Buffer{}
		u := &updater{e: e, in: in, arch: runtime.GOARCH, res: &UpdateResult{}}
		updateTestHook(u)
		u.engineReconcile()
		want := map[bool]string{false: newSha, true: oldSha}[fail]
		if f.checks != 1 || f.current("claude") != want || !f.record().Switch.Done {
			t.Fatalf("fail %v: checks %d current %s %+v", fail, f.checks, f.current("claude"), f.record().Switch)
		}
	}
}

// review 7: a Codex placed again before the switch (a prune took it) keeps its model catalog
func TestCodexPlacedAgainKeepsItsCatalog(t *testing.T) {
	f := newEngineFix(t, "0.1.0")
	var in map[string]any
	must(t, json.Unmarshal([]byte(f.tb.file("root/install.json")), &in))
	in["engines"] = []string{"codex"}
	b, _ := json.Marshal(in)
	must(t, os.WriteFile(f.base("root/install.json"), b, 0o644))
	oldProg := fakeELF(runtime.GOARCH, "", "version=0.163.0")
	oldSha := f.install("codex", oldProg)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"codex": {Version: "0.163.0", Sha12: oldSha, LockSha256: strings.Repeat("a", 64), Source: "lock"}}})
	prog := fakeELF(runtime.GOARCH, "", "version=0.172.0")
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	tw.WriteHeader(&tar.Header{Name: "codex-x", Typeflag: tar.TypeReg, Size: int64(len(prog)), Mode: 0o755})
	tw.Write(prog)
	tw.Close()
	gz.Close()
	lock := lockJSON(map[string]map[string]any{"codex": {"version": "0.172.0", "url": f.serve("/codex.tar.gz", buf.Bytes()), "sha256": sum256(buf.Bytes()), "size": buf.Len(), "member": "codex-x"}})
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lock), "0.2.0")
	newSha := sum256(prog)[:12]
	pruned := false
	f.hooks(nil, func(u *updater) {
		inner := u.liveTurns
		u.liveTurns = func() (int, error) {
			if !pruned && fileExists(f.base("app/engines/codex", newSha, "codex")) {
				pruned = true
				os.RemoveAll(f.base("app/engines/codex", newSha))
			}
			return inner()
		}
	})
	code, r, errs := f.update("--bundle", arch, "--pubkey", k)
	if code != 0 || !pruned || f.current("codex") != newSha || !fileExists(f.base("app/engines/codex", newSha, "model_catalog.json")) {
		t.Fatalf("%d pruned %v %+v %s", code, pruned, r.Engines, errs)
	}
}

// review 8: engine downloads follow redirects over https only, never to plain http (not even this machine); a
// download that waited for a quiet moment is not fetched again by the next run
func TestEngineDownloadRedirectsAndKeptDownloads(t *testing.T) {
	for _, c := range []struct {
		to string
		ok bool
	}{{"https://objects.githubusercontent.com/x", true}, {"http://127.0.0.1:1/x", false}, {"http://example.com/x", false}} {
		req, _ := http.NewRequest("GET", c.to, nil)
		if err := engineRedirect(req, nil); (err == nil) != c.ok {
			t.Errorf("%s: %v", c.to, err)
		}
	}
	f := newEngineFix(t, "0.1.0")
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	priv, k := newKey(t)
	arch := archiveOf(t, bundleWith(t, "0.2.0", priv, lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")})), "0.2.0")
	must(t, os.MkdirAll(f.base(".install-tmp"), 0o700))
	must(t, os.Chmod(f.base(".install-tmp"), 0o700))
	// the app's switch fails twice (the switch is the step after the download): the second run takes the kept download
	f.hooks(nil, func(u *updater) {
		u.runAsSrv = func(args []string, _ []string) (string, error) { return "", errors.New("exit status 1") }
	})
	f.update("--bundle", arch, "--pubkey", k)
	f.update("--bundle", arch, "--pubkey", k)
	if f.hits["/c/claude"] != 1 {
		t.Fatalf("downloaded %d times", f.hits["/c/claude"])
	}
	// switched: the kept download goes
	f.hooks(nil, nil)
	if code, _, errs := f.update("--bundle", arch, "--pubkey", k); code != 0 || f.hits["/c/claude"] != 1 || fileExists(f.base(".install-tmp/engine-downloads", "claude-"+sum256(nb))) {
		t.Fatalf("%d hits %d %s", code, f.hits["/c/claude"], errs)
	}
}

// re-review of #988, 1: kept downloads go when the pin turns out installed already, and for an engine the install does
// not have or the lock does not name
func TestKeptDownloadsAreDropped(t *testing.T) {
	f := newEngineFix(t, "0.2.0")
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	sha := f.install("claude", nb) // the pinned build is installed, the record is from before it
	must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.2.0\n"), 0o644))
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: sha, LockSha256: strings.Repeat("e", 64), Source: "lock"}}})
	f.writeRootLock(lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")}))
	kept := f.base(".install-tmp/engine-downloads")
	must(t, os.MkdirAll(kept, 0o700))
	must(t, os.Chmod(f.base(".install-tmp"), 0o700))
	for _, n := range []string{"claude-" + sum256(nb), "codex-" + strings.Repeat("c", 64)} {
		must(t, os.WriteFile(filepath.Join(kept, n), nb, 0o600))
	}
	e := newEnv()
	e.base = f.tb.base
	e.stderr = &bytes.Buffer{}
	in, err := loadInstall(e)
	must(t, err)
	u := &updater{e: e, in: in, arch: runtime.GOARCH, res: &UpdateResult{}, work: t.TempDir()}
	f.hooks(nil, nil)
	updateTestHook(u)
	u.enginesPrepare(f.base("root", enginesLockFile), "")
	if ents, _ := os.ReadDir(kept); len(ents) != 0 || stepOfEngine(*u.res, "claude").Reason != "already installed" {
		t.Fatalf("kept %v, %+v", ents, u.res.Engines)
	}
}

// re-review of #988, 2: no catch-up while the bootstrap has a version pending (its outcome decides the engines)
func TestNoCatchUpWhileAVersionIsPending(t *testing.T) {
	f := newEngineFix(t, "0.2.0")
	prog := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.333")
	oldSha := f.install("claude", prog)
	must(t, os.WriteFile(f.base("root/VERSION"), []byte("0.2.0\n"), 0o644))
	f.writeRecord(&enginesRecord{Engines: map[string]engineEntry{"claude": {Version: "2.1.333", Sha12: oldSha, LockSha256: sum256(prog), Source: "lock"}}})
	nb := fakeELF(runtime.GOARCH, glibcLoader, "version=2.1.340")
	f.writeRootLock(lockJSON(map[string]map[string]any{"claude": claudeEntry(f.serve("/c/claude", nb), nb, "2.1.340")}))
	e := newEnv()
	e.base = f.tb.base
	in, err := loadInstall(e)
	must(t, err)
	u := &updater{e: e, in: in, arch: runtime.GOARCH, res: &UpdateResult{}}
	f.tb.writeState(`{"format":1,"current":"0.1.0","pending":"0.2.0","history":[]}`)
	if u.catchUpAllowed() || u.enginesBehind() {
		t.Fatal("caught up while 0.2.0 is pending")
	}
	f.tb.writeState(`{"format":1,"current":"0.2.0","pending":null,"history":[]}`)
	if !u.catchUpAllowed() || !u.enginesBehind() {
		t.Fatal("no catch-up once the version is kept")
	}
}
