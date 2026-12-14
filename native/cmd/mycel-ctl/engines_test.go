package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"mycel/native/internal/bundle"
)

// The engines follow the pins of the app (engines.go, docs/decisions/20261213-engine-swap-on-update.md).

func sum256(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

// fakeELF: the first bytes of a 64-bit ELF program of this processor (engines.sh elf_arch reads the header only)
func fakeELF(tag string) []byte {
	b := make([]byte, 64)
	copy(b, "\x7fELF")
	b[4] = 2
	if runtime.GOARCH == "arm64" {
		b[18], b[19] = 0xb7, 0x00
	} else {
		b[18], b[19] = 0x3e, 0x00
	}
	return append(b, []byte(tag)...)
}

// codexTarGz: a Codex release archive (tar.gz) whose member codex-linux is bin. Its hash is not bin's, as for the
// real release (the lock pins both: sha256/size the archive's, memberSha256/memberSize the program's).
func codexTarGz(bin []byte) []byte {
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	w := tar.NewWriter(z)
	_ = w.WriteHeader(&tar.Header{Name: "codex-linux", Mode: 0o755, Size: int64(len(bin)), Typeflag: tar.TypeReg})
	_, _ = w.Write(bin)
	_ = w.Close()
	_ = z.Close()
	return b.Bytes()
}

// engineLockJSON: a lock that pins claude (and codex when codexBin is not nil) for this processor
func engineLockJSON(claudeVer string, claudeBin []byte, codexVer string, codexBin []byte) string {
	arch := "linux-" + runtime.GOARCH
	lock := map[string]any{"format": 1, "claude": map[string]any{"version": claudeVer,
		arch: map[string]any{"url": "https://downloads.claude.ai/claude-code-releases/" + claudeVer + "/claude", "sha256": sum256(claudeBin), "size": len(claudeBin)}}}
	if codexBin != nil {
		lock["codex"] = map[string]any{"version": codexVer, "modelCatalog": "engines/codex-" + codexVer + ".model_catalog.json",
			arch: map[string]any{"url": "https://github.com/openai/codex/releases/download/rust-v" + codexVer + "/codex.tar.gz", "sha256": sum256(codexTarGz(codexBin)), "size": len(codexTarGz(codexBin)), "member": "codex-linux",
				"memberSha256": sum256(codexBin), "memberSize": len(codexBin)}}
	}
	b, _ := json.Marshal(lock)
	return string(b)
}

// writeVersion writes a signed version folder (the test key) with these extra files
func writeVersion(t *testing.T, dir, v string, priv ed25519.PrivateKey, files map[string]string) {
	t.Helper()
	base := map[string]string{"bin/bun": "bun " + v, "server/src/main.js": "main", "root/mycel-launcher": "old launcher", "root/mycel-ctl": "ctl"}
	for p, c := range files {
		base[p] = c
	}
	for p, c := range base {
		must(t, os.MkdirAll(filepath.Dir(filepath.Join(dir, p)), 0o755))
		mode := os.FileMode(0o644)
		if strings.HasPrefix(p, "bin/") || strings.HasPrefix(p, "root/") {
			mode = 0o755
		}
		must(t, os.WriteFile(filepath.Join(dir, p), []byte(c), mode))
	}
	must(t, bundle.WriteManifest(dir, v, priv))
}

// installEngine puts a program at app/engines/<name>/<sha12>/<name> and points current at it; returns the sha12
func installEngine(t *testing.T, tb *testBase, name string, bin []byte) string {
	t.Helper()
	s := sum256(bin)[:12]
	d := filepath.Join(tb.base, "app/engines", name, s)
	must(t, os.MkdirAll(d, 0o750))
	must(t, os.WriteFile(filepath.Join(d, name), bin, 0o750))
	cur := filepath.Join(tb.base, "app/engines", name, "current")
	os.Remove(cur)
	must(t, os.Symlink(s, cur))
	return s
}

func engineCurrent(tb *testBase, name string) string {
	t, _ := os.Readlink(filepath.Join(tb.base, "app/engines", name, "current"))
	return t
}

// engineRig: a test install at 0.1.0 whose version folder is signed and pins oldBin, with that engine installed, and
// fakes for the engine script. fetched counts the fetches; fetch and version can be changed by the test.
type engineRig struct {
	tb       *testBase
	priv     ed25519.PrivateKey
	key      string
	fetched  map[string]int
	fetch    func(l engineLock, out string) error
	version  func(path string) string
	switched string
	onSwitch func(v string)
	busy     int
}

func newEngineRig(t *testing.T, oldBin []byte, hosted bool) *engineRig {
	tb := newTestBase(t, "0.1.0")
	systemdRunDir = filepath.Join(t.TempDir(), "none")
	t.Cleanup(func() { systemdRunDir = "/run/systemd/system" })
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	r := &engineRig{tb: tb, priv: priv, key: base64.StdEncoding.EncodeToString(pub), fetched: map[string]int{}}
	writeVersion(t, filepath.Join(tb.base, "app/versions/0.1.0"), "0.1.0", priv, map[string]string{engineLockFile: engineLockJSON("2.1.305", oldBin, "", nil)})
	installEngine(t, tb, "claude", oldBin)
	if hosted {
		var in map[string]any
		b, _ := os.ReadFile(filepath.Join(tb.base, "root/install.json"))
		must(t, json.Unmarshal(b, &in))
		in["hosted"] = true
		b, _ = json.Marshal(in)
		must(t, os.WriteFile(filepath.Join(tb.base, "root/install.json"), b, 0o644))
	}
	r.version = func(string) string { return "" }
	updateHooks(t, tb, func(v string) {
		r.switched = v
		if r.onSwitch != nil {
			r.onSwitch(v)
			return
		}
		os.Remove(filepath.Join(tb.base, "app/current"))
		os.Symlink("versions/"+v, filepath.Join(tb.base, "app/current"))
		tb.health.Store(v)
	})
	base := updateTestHook
	updateTestHook = func(u *updater) {
		base(u)
		u.liveTurns = func() (int, error) { return r.busy, nil }
		u.engOwner = func() (account, error) { return account{os.Getuid(), os.Getgid()}, nil }
		u.engFetch = func(script string, l engineLock, out string) error {
			r.fetched[l.Name]++
			if r.fetch == nil {
				return errors.New("no fetch in this test")
			}
			return r.fetch(l, out)
		}
		u.engVersion = func(script, path string) string { return r.version(path) }
	}
	// engines.sh in root/ (the fetch is faked; the script must only be there)
	must(t, os.WriteFile(filepath.Join(tb.base, "root", engineScriptName), []byte("#!/bin/bash\nexit 1\n"), 0o644))
	return r
}

// archiveOf: a signed bundle of v with these files, as an update archive
func (r *engineRig) archiveOf(t *testing.T, v string, files map[string]string) string {
	dir := filepath.Join(t.TempDir(), v)
	files["root/"+engineScriptName] = "#!/bin/bash\nexit 1\n"
	writeVersion(t, dir, v, r.priv, files)
	arch := filepath.Join(t.TempDir(), v+".tar.zst")
	mkArchive(t, dir, arch, nil)
	return arch
}

func (r *engineRig) update(t *testing.T, args ...string) (int, UpdateResult) {
	t.Helper()
	return r.tb.update(t, append(args, "--pubkey", r.key)...)
}

func TestEngineSameShaIsNothing(t *testing.T) {
	old := fakeELF("claude 2.1.305")
	r := newEngineRig(t, old, false)
	prev := engineCurrent(r.tb, "claude")
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.305", old, "", nil)})
	code, res := r.update(t, "--bundle", arch)
	if code != 0 || res.Result != "ok" || !res.AppUpdated || r.switched != "0.2.0" {
		t.Fatalf("%d %+v", code, res)
	}
	if r.fetched["claude"] != 0 || engineCurrent(r.tb, "claude") != prev {
		t.Fatalf("fetched %v, current %s", r.fetched, engineCurrent(r.tb, "claude"))
	}
	for _, n := range res.Notes {
		if strings.Contains(n, "engine") {
			t.Fatalf("a note about the engines: %q", n)
		}
	}
	if _, err := os.Stat(filepath.Join(r.tb.base, "root", engineStateFile)); err == nil {
		t.Fatal("root/engines.json written for nothing")
	}
}

func TestEngineNewPinIsStagedAndFlippedWithTheSwitch(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	codex := fakeELF("codex 0.175.0")
	r := newEngineRig(t, old, false)
	must(t, os.WriteFile(filepath.Join(r.tb.base, "root/install.json"), []byte(strings.Replace(r.tb.file("root/install.json"), `"engines":["claude"]`, `"engines":["claude","codex"]`, 1)), 0o644))
	oldSha := engineCurrent(r.tb, "claude")
	r.fetch = func(l engineLock, out string) error {
		switch l.Name {
		case "claude":
			if l.FetchSha256 != sum256(neu) || l.Sha256 != sum256(neu) {
				return errors.New("claude: the download is the program")
			}
			return os.WriteFile(out, neu, 0o600)
		default:
			// the script checks the archive (sha256) and unpacks the program (memberSha256); root checks the program
			if l.FetchSha256 != sum256(codexTarGz(codex)) || l.FetchSize != int64(len(codexTarGz(codex))) || l.Sha256 != sum256(codex) || l.Size != int64(len(codex)) {
				return fmt.Errorf("codex pins: %+v", l)
			}
			return os.WriteFile(out, codex, 0o600)
		}
	}
	r.version = func(p string) string {
		if strings.Contains(p, "/claude/") {
			return "2.1.333"
		}
		return "0.175.0"
	}
	// at the switch the engines are flipped already (the new app starts with them), the old folder still there
	var atSwitch string
	r.onSwitch = func(v string) {
		atSwitch = engineCurrent(r.tb, "claude")
		os.Remove(filepath.Join(r.tb.base, "app/current"))
		os.Symlink("versions/"+v, filepath.Join(r.tb.base, "app/current"))
		r.tb.health.Store(v)
	}
	cat := `{"models":[]}`
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "0.175.0", codex), "engines/codex-0.175.0.model_catalog.json": cat})
	code, res := r.update(t, "--bundle", arch)
	if code != 0 || res.Result != "ok" {
		t.Fatalf("%d %+v", code, res)
	}
	want := sum256(neu)[:12]
	if atSwitch != want || engineCurrent(r.tb, "claude") != want || r.fetched["claude"] != 1 {
		t.Fatalf("at switch %s, now %s, want %s, fetched %v", atSwitch, engineCurrent(r.tb, "claude"), want, r.fetched)
	}
	p := filepath.Join(r.tb.base, "app/engines/claude", want, "claude")
	st, err := os.Stat(p)
	must(t, err)
	if b, _ := os.ReadFile(p); string(b) != string(neu) || st.Mode().Perm() != 0o750 {
		t.Fatalf("installed engine %v", st.Mode())
	}
	if d, _ := os.Stat(filepath.Dir(p)); d.Mode().Perm() != 0o750 {
		t.Fatalf("engine folder %v", d.Mode())
	}
	// the previous one stays for a roll-back
	if _, err := os.Stat(filepath.Join(r.tb.base, "app/engines/claude", oldSha, "claude")); err != nil {
		t.Fatal("previous engine removed")
	}
	// codex (not installed before) has its catalog next to it
	cx := sum256(codex)[:12]
	if engineCurrent(r.tb, "codex") != cx || r.tb.file("app/engines/codex/"+cx+"/"+codexCatalogName) != cat {
		t.Fatalf("codex %s, catalog %q", engineCurrent(r.tb, "codex"), r.tb.file("app/engines/codex/"+cx+"/"+codexCatalogName))
	}
	if st, _ := os.Stat(filepath.Join(r.tb.base, "app/engines/codex", cx, codexCatalogName)); st.Mode().Perm() != 0o640 {
		t.Fatalf("catalog mode %v", st.Mode())
	}
	if !strings.Contains(strings.Join(res.Notes, "\n"), "engine claude: 2.1.333 ("+want+") installed, previous "+oldSha+" kept") {
		t.Fatalf("notes %q", res.Notes)
	}
	// status: in place
	s := engineStatuses(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH)
	if len(s) != 2 || !s[0].InPlace || !s[1].InPlace || engineCheck(s) != "ok" {
		t.Fatalf("%+v", s)
	}
}

func TestEngineFetchFailureNeverBlocksTheApp(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	prev := engineCurrent(r.tb, "claude")
	r.fetch = func(l engineLock, out string) error {
		return errors.New("downloading https://downloads.claude.ai/x failed: this server must reach downloads.claude.ai over https")
	}
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	code, res := r.update(t, "--bundle", arch)
	if code != 0 || res.Result != "ok" || !res.AppUpdated || r.switched != "0.2.0" {
		t.Fatalf("the app must update: %d %+v", code, res)
	}
	if engineCurrent(r.tb, "claude") != prev {
		t.Fatal("current moved without the engine")
	}
	// tried once before the switch; not again at the end for the same pin in this run (the app's pin now): never silent
	if r.fetched["claude"] != 1 || !strings.Contains(strings.Join(res.Notes, "\n"), "must reach downloads.claude.ai") {
		t.Fatalf("fetched %v notes %q", r.fetched, res.Notes)
	}
	st := readEngineState(r.tb.ctlEnv())
	if rec := st.Engines["claude"]; rec.Result != "failed" || rec.Want != sum256(neu) || rec.App != "0.2.0" {
		t.Fatalf("%+v", st)
	}
	s := engineStatuses(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH)
	if len(s) != 1 || s[0].InPlace || s[0].Record == nil || engineCheck(s) != "warn" {
		t.Fatalf("%+v", s)
	}
	_, out, _ := r.tb.ctl("", "status")
	if !strings.Contains(out, "engine claude: NOT THE PIN of 0.2.0: installed "+prev+", pinned 2.1.333") || !strings.Contains(out, "must reach downloads.claude.ai") {
		t.Fatalf("status: %s", out)
	}
	// the timer waits engineRetry before it tries again; its look says nothing is pending meanwhile
	if why := enginesPending(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH, r.tb.ctlEnv().now()); why != "" {
		t.Fatalf("pending within the retry wait: %s", why)
	}
	// an administrator's run tries again at once and installs it
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	code, res = r.update(t, "--bundle", arch)
	if code != 0 || res.AppUpdated || engineCurrent(r.tb, "claude") != sum256(neu)[:12] {
		t.Fatalf("not caught up: %d %+v", code, res)
	}
	if _, ok := readEngineState(r.tb.ctlEnv()).Engines["claude"]; ok {
		t.Fatal("the record stays after the engine is in place")
	}
}

func TestEngineRollBackPutsThePreviousBack(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	prev := engineCurrent(r.tb, "claude")
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	var atSwitch string
	r.onSwitch = func(v string) {
		// the switch happened with the new engine; the bootstrap rolls the version back (app/current stays 0.1.0)
		atSwitch = engineCurrent(r.tb, "claude")
		st := `{"format":1,"current":"0.1.0","previous":null,"pending":null,"pendingSince":null,"attempts":0,"history":[{"at":"x","from":"` + v + `","to":"0.1.0","result":"rolled_back","detail":"the AI engine could not start"}]}`
		os.WriteFile(filepath.Join(r.tb.base, "app/state.json"), []byte(st), 0o644)
	}
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	code, res := r.update(t, "--bundle", arch)
	if code != 10 || res.Result != "rolled_back" {
		t.Fatalf("%d %+v", code, res)
	}
	if atSwitch != sum256(neu)[:12] {
		t.Fatalf("not flipped with the switch: %s", atSwitch)
	}
	// back on the previous engine, without a download (its folder was kept)
	if engineCurrent(r.tb, "claude") != prev || r.fetched["claude"] != 1 {
		t.Fatalf("current %s (want %s), fetched %v", engineCurrent(r.tb, "claude"), prev, r.fetched)
	}
	// the new one stays too (the next try uses it again, the server's prune decides)
	if _, err := os.Stat(filepath.Join(r.tb.base, "app/engines/claude", sum256(neu)[:12], "claude")); err != nil {
		t.Fatal("staged engine removed")
	}
	s := engineStatuses(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH)
	if len(s) != 1 || !s[0].InPlace || s[0].App != "0.1.0" {
		t.Fatalf("%+v", s)
	}
}

func TestEngineFailedSwitchFlipsBack(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	prev := engineCurrent(r.tb, "claude")
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	base := updateTestHook
	updateTestHook = func(u *updater) {
		base(u)
		u.runAsSrv = func(args []string, _ []string) (string, error) { return "", errors.New("exit status 1") }
	}
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	if code, res := r.update(t, "--bundle", arch); code == 0 {
		t.Fatalf("%+v", res)
	}
	if engineCurrent(r.tb, "claude") != prev {
		t.Fatalf("current %s after a failed switch", engineCurrent(r.tb, "claude"))
	}
}

func TestEngineVersionMismatch(t *testing.T) {
	for _, hosted := range []bool{false, true} {
		t.Run(fmt.Sprint("hosted=", hosted), func(t *testing.T) {
			old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
			r := newEngineRig(t, old, hosted)
			prev := engineCurrent(r.tb, "claude")
			r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
			r.version = func(string) string { return "2.1.330" }
			arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
			code, res := r.update(t, "--bundle", arch)
			if code != 0 || !res.AppUpdated {
				t.Fatalf("%d %+v", code, res)
			}
			if engineCurrent(r.tb, "claude") != prev {
				t.Fatal("an engine of another version was installed")
			}
			// the folder it placed for the check never had the pin's name (prune.ts removes .prune-* a day later), and
			// the running engine's folder was not touched
			if _, err := os.Stat(filepath.Join(r.tb.base, "app/engines/claude", sum256(neu)[:12])); err == nil {
				t.Fatal("the checked folder got the pin's name")
			}
			if b, _ := os.ReadFile(filepath.Join(r.tb.base, "app/engines/claude/current/claude")); string(b) != string(old) {
				t.Fatal("the running engine changed")
			}
			rec := readEngineState(r.tb.ctlEnv()).Engines["claude"]
			s := engineStatuses(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH)
			if hosted && (rec.Result != "refused" || engineCheck(s) != "fail") || !hosted && (rec.Result != "mismatch" || engineCheck(s) != "warn") {
				t.Fatalf("%+v %s", rec, engineCheck(s))
			}
			if !strings.Contains(rec.Detail, "it says version 2.1.330, the pin is 2.1.333") {
				t.Fatalf("%q", rec.Detail)
			}
		})
	}
}

// A server whose app updated itself (the app cannot swap an engine) catches up at the next run, at a quiet moment.
func TestEngineCatchUpOfTheRunningApp(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	prev := engineCurrent(r.tb, "claude")
	// the app took 0.2.0 by itself: its folder (with the new pin) is current, the engine is the old one
	writeVersion(t, filepath.Join(r.tb.base, "app/versions/0.2.0"), "0.2.0", r.priv, map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	os.Remove(filepath.Join(r.tb.base, "app/current"))
	must(t, os.Symlink("versions/0.2.0", filepath.Join(r.tb.base, "app/current")))
	r.tb.health.Store("0.2.0")
	must(t, os.WriteFile(filepath.Join(r.tb.base, "root/VERSION"), []byte("0.2.0\n"), 0o644))
	if why := enginesPending(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH, r.tb.ctlEnv().now()); !strings.Contains(why, "engine claude is not the pin of 0.2.0 (2.1.333)") {
		t.Fatalf("pending: %q", why)
	}
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	// answers run: staged, not switched; says so
	r.busy = 2
	code, res := r.update(t, "--bundle", arch, "--max-wait", "0")
	if code != 0 || res.AppUpdated || engineCurrent(r.tb, "claude") != prev {
		t.Fatalf("%d %+v current %s", code, res, engineCurrent(r.tb, "claude"))
	}
	if rec := readEngineState(r.tb.ctlEnv()).Engines["claude"]; rec.Result != "waiting" || !strings.Contains(rec.Detail, "2 answer(s) running") {
		t.Fatalf("%+v", rec)
	}
	// quiet: switched, the staged folder used again (no second download)
	r.busy = 0
	code, res = r.update(t, "--bundle", arch)
	if code != 0 || engineCurrent(r.tb, "claude") != sum256(neu)[:12] || r.fetched["claude"] != 1 {
		t.Fatalf("%d %+v current %s fetched %v", code, res, engineCurrent(r.tb, "claude"), r.fetched)
	}
	if why := enginesPending(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH, r.tb.ctlEnv().now()); why != "" {
		t.Fatalf("still pending: %s", why)
	}
}

// The running version's lock is the server account's file: a lock that is not the signed one is never acted on.
func TestEngineRunningLockMustVerify(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	prev := engineCurrent(r.tb, "claude")
	// the server account rewrites the lock of the version that runs
	must(t, os.WriteFile(filepath.Join(r.tb.base, "app/versions/0.1.0", engineLockFile), []byte(engineLockJSON("2.1.333", neu, "", nil)), 0o644))
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	arch := r.archiveOf(t, "0.1.0", map[string]string{engineLockFile: engineLockJSON("2.1.305", old, "", nil)})
	_, res := r.update(t, "--bundle", arch)
	if engineCurrent(r.tb, "claude") != prev || r.fetched["claude"] != 0 {
		t.Fatalf("acted on a changed lock: current %s fetched %v", engineCurrent(r.tb, "claude"), r.fetched)
	}
	if !strings.Contains(strings.Join(res.Notes, "\n"), "engines.lock.json changed since the release") {
		t.Fatalf("notes %q", res.Notes)
	}
	// a version folder without its signature (and the lock that matches its manifest again): not acted on either
	writeVersion(t, filepath.Join(r.tb.base, "app/versions/0.1.0"), "0.1.0", r.priv, map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	must(t, os.Remove(filepath.Join(r.tb.base, "app/versions/0.1.0/manifest.sig")))
	_, res = r.update(t, "--bundle", arch)
	if engineCurrent(r.tb, "claude") != prev || r.fetched["claude"] != 0 || !strings.Contains(strings.Join(res.Notes, "\n"), "manifest.sig missing") {
		t.Fatalf("acted on an unsigned version: current %s fetched %v notes %q", engineCurrent(r.tb, "claude"), r.fetched, res.Notes)
	}
}

// app/engines belongs to the server account: a link there is never followed by root.
func TestEngineNeverFollowsALink(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	elsewhere := t.TempDir()
	must(t, os.Rename(filepath.Join(r.tb.base, "app/engines/claude"), filepath.Join(elsewhere, "claude")))
	must(t, os.Symlink(filepath.Join(elsewhere, "claude"), filepath.Join(r.tb.base, "app/engines/claude")))
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	code, res := r.update(t, "--bundle", arch)
	if code != 0 || !res.AppUpdated {
		t.Fatalf("%d %+v", code, res)
	}
	if _, err := os.Stat(filepath.Join(elsewhere, "claude", sum256(neu)[:12])); err == nil {
		t.Fatal("root wrote through a link")
	}
	if rec := readEngineState(r.tb.ctlEnv()).Engines["claude"]; rec.Result != "failed" || !strings.Contains(rec.Detail, "a link or not a folder") {
		t.Fatalf("%+v", rec)
	}
}

// The real engines.sh: a hosted tenant takes the engine from the host's read-only cache (no network), checked; a cache
// file that does not match is not used, and the download (an address this test cannot reach) fails.
func TestEngineScriptHostedCache(t *testing.T) {
	script, _ := filepath.Abs("../../../scripts/linux/engines.sh")
	if _, err := os.Stat(script); err != nil {
		t.Skip("no scripts/linux/engines.sh")
	}
	bin := fakeELF("claude 2.1.333")
	l := engineLock{Name: "claude", Version: "2.1.333", URL: "https://127.0.0.1:1/claude", Sha256: sum256(bin), Size: int64(len(bin)), FetchSha256: sum256(bin), FetchSize: int64(len(bin))}
	cache := t.TempDir()
	prev := engineCacheDir
	engineCacheDir = cache
	t.Cleanup(func() { engineCacheDir = prev })
	must(t, os.MkdirAll(filepath.Join(cache, "claude", l.sha12()), 0o755))
	must(t, os.WriteFile(filepath.Join(cache, "claude", l.sha12(), "claude"), bin, 0o644))
	u := &updater{arch: runtime.GOARCH, in: &Install{AgentUser: "nobody"}}
	out := filepath.Join(t.TempDir(), "engine-claude")
	if err := u.fetchEngineScript(script, l, out); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(out); string(b) != string(bin) {
		t.Fatal("not the cached program")
	}
	// a cache file with other bytes: not used; the download is tried and fails with its address
	must(t, os.WriteFile(filepath.Join(cache, "claude", l.sha12(), "claude"), fakeELF("other"), 0o644))
	out2 := filepath.Join(t.TempDir(), "engine-claude")
	err := u.fetchEngineScript(script, l, out2)
	if err == nil || !strings.Contains(err.Error(), "127.0.0.1") {
		t.Fatalf("%v", err)
	}
	if _, err := os.Stat(out2); err == nil {
		t.Fatal("a file that did not match stays")
	}
	// a program of another processor is refused
	other := fakeELF("x")
	if runtime.GOARCH == "arm64" {
		other[18] = 0x3e
	} else {
		other[18] = 0xb7
	}
	l2 := engineLock{Name: "claude", Version: "2.1.333", URL: l.URL, Sha256: sum256(other), Size: int64(len(other)), FetchSha256: sum256(other), FetchSize: int64(len(other))}
	must(t, os.MkdirAll(filepath.Join(cache, "claude", l2.sha12()), 0o755))
	must(t, os.WriteFile(filepath.Join(cache, "claude", l2.sha12(), "claude"), other, 0o644))
	if err := u.fetchEngineScript(script, l2, filepath.Join(t.TempDir(), "e")); err == nil || !strings.Contains(err.Error(), "not a Linux "+runtime.GOARCH+" program") {
		t.Fatalf("%v", err)
	}
}

func TestParseEngineLockRefusesBadPins(t *testing.T) {
	bin := fakeELF("x")
	good := engineLockJSON("2.1.333", bin, "", nil)
	if l, err := parseEngineLock([]byte(good), runtime.GOARCH, nil); err != nil || l["claude"].Sha256 != sum256(bin) {
		t.Fatalf("%v %+v", err, l)
	}
	for _, bad := range []string{
		strings.Replace(good, "https://", "http://", 1),
		strings.Replace(good, "downloads.claude.ai", "evil host", 1),
		strings.Replace(good, `"2.1.333"`, `"latest"`, 1),
		strings.Replace(good, sum256(bin), "abc", 1),
	} {
		if _, err := parseEngineLock([]byte(bad), runtime.GOARCH, nil); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
	// a catalog outside the version folder
	codex := fakeELF("c")
	lc := strings.Replace(engineLockJSON("2.1.333", bin, "0.175.0", codex), "engines/codex-0.175.0.model_catalog.json", "../../etc/passwd", 1)
	if _, err := parseEngineLock([]byte(lc), runtime.GOARCH, func(string) ([]byte, error) { return []byte("{}"), nil }); err == nil {
		t.Error("catalog path with .. accepted")
	}
	// no entry for this processor: nothing to follow
	if l, err := parseEngineLock([]byte(`{"format":1,"claude":{"version":"2.1.333"}}`), runtime.GOARCH, nil); err != nil || len(l) != 0 {
		t.Fatalf("%v %+v", err, l)
	}
}

// ctlEnv and install: the env and install.json a command of this test base uses
func (tb *testBase) ctlEnv() *env {
	e := newEnv()
	e.base = tb.base
	return e
}

func (tb *testBase) install(t *testing.T) *Install {
	in, err := loadInstall(tb.ctlEnv())
	must(t, err)
	return in
}

// The update timer: an app-only release stays the app's, but the engines of the app that runs are root's work in the
// window (the app took 0.2.18 by itself and cannot swap an engine): installed without a bundle download.
func TestScheduledTimerCatchesUpTheEngines(t *testing.T) {
	f := newFeedServer(t)
	f.channel("0.2.19", false) // app-only, newer than the 0.2.18 that runs
	tb := schedBase(t, f)
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	writeVersion(t, filepath.Join(tb.base, "app/versions/0.2.18"), "0.2.18", f.priv, map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	prev := installEngine(t, tb, "claude", old)
	must(t, os.WriteFile(filepath.Join(tb.base, "root", engineScriptName), []byte("#!/bin/bash\nexit 1\n"), 0o644))
	r := &schedRun{clock: at("2026-11-01T18:10:00Z"), window: "03:00-05:00", zone: "Asia/Seoul"}
	scheduledHooks(t, tb, r)
	fetched := 0
	base := updateTestHook
	updateTestHook = func(u *updater) {
		base(u)
		u.engOwner = func() (account, error) { return account{os.Getuid(), os.Getgid()}, nil }
		u.engFetch = func(script string, l engineLock, out string) error { fetched++; return os.WriteFile(out, neu, 0o600) }
		u.engVersion = func(string, string) string { return "2.1.333" }
	}
	code, res := tb.scheduled(t, f)
	if code != 0 || res.Result != "ok" || res.AppUpdated || r.switched != "" || f.downloaded() != 0 {
		t.Fatalf("%d %+v switched %q downloads %d", code, res, r.switched, f.downloaded())
	}
	if engineCurrent(tb, "claude") != sum256(neu)[:12] || fetched != 1 {
		t.Fatalf("current %s (was %s), fetched %d, notes %q", engineCurrent(tb, "claude"), prev, fetched, res.Notes)
	}
	// the next check has nothing to do for the engines
	if why := enginesPending(tb.ctlEnv(), tb.install(t), runtime.GOARCH, r.clock.now()); why != "" {
		t.Fatal(why)
	}
}

// Codex's pins: the archive's (what engines.sh downloads and checks) and the program's (what is kept, its folder name,
// every later comparison). A lock without the program's pin (made before it existed) pins no Codex.
func TestParseEngineLockCodexPinsTheProgram(t *testing.T) {
	bin, codex := fakeELF("x"), fakeELF("codex 0.175.0")
	good := engineLockJSON("2.1.333", bin, "0.175.0", codex)
	l, err := parseEngineLock([]byte(good), runtime.GOARCH, nil)
	if err != nil {
		t.Fatal(err)
	}
	c := l["codex"]
	if c.Sha256 != sum256(codex) || c.sha12() != sum256(codex)[:12] || c.Size != int64(len(codex)) ||
		c.FetchSha256 != sum256(codexTarGz(codex)) || c.FetchSize != int64(len(codexTarGz(codex))) || c.FetchSha256 == c.Sha256 {
		t.Fatalf("%+v", c)
	}
	if cl := l["claude"]; cl.FetchSha256 != cl.Sha256 || cl.FetchSize != cl.Size {
		t.Fatalf("claude: the download is the program: %+v", cl)
	}
	for name, bad := range map[string]string{
		"bad member sha":   strings.Replace(good, sum256(codex), "abc", 1),
		"no member size":   strings.Replace(good, fmt.Sprintf(`"memberSize":%d`, len(codex)), `"memberSize":0`, 1),
		"member option":    strings.Replace(good, `"member":"codex-linux"`, `"member":"--to-command=sh"`, 1),
		"zero size":        strings.Replace(good, fmt.Sprintf(`"size":%d`, len(bin)), `"size":0`, 1),
		"no member sha":    strings.Replace(good, `"memberSha256":"`+sum256(codex)+`"`, `"memberSha256":""`, 1),
		"zero member size": strings.Replace(good, fmt.Sprintf(`"memberSize":%d`, len(codex)), `"memberSize":-1`, 1),
	} {
		if bad == good {
			t.Fatalf("%s: the test did not change the lock", name)
		}
		if _, err := parseEngineLock([]byte(bad), runtime.GOARCH, nil); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
	old := strings.Replace(strings.Replace(good, `,"memberSha256":"`+sum256(codex)+`"`, "", 1), fmt.Sprintf(`,"memberSize":%d`, len(codex)), "", 1)
	if l, err := parseEngineLock([]byte(old), runtime.GOARCH, nil); err != nil || len(l) != 1 || l["claude"].Name != "claude" {
		t.Fatalf("a lock without the program's pin: %v %+v", err, l)
	}
}

// current names the pin's folder but its program is not the pin (damaged): the new folder takes its place in one
// exchange, so current never names a missing folder; the damaged one goes aside for prune.ts.
func TestEngineDamagedCurrentIsExchanged(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	sha := sum256(neu)[:12]
	d := filepath.Join(r.tb.base, "app/engines/claude", sha)
	must(t, os.MkdirAll(d, 0o750))
	must(t, os.WriteFile(filepath.Join(d, "claude"), []byte("damaged"), 0o750))
	cur := filepath.Join(r.tb.base, "app/engines/claude/current")
	os.Remove(cur)
	must(t, os.Symlink(sha, cur))
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	if code, res := r.update(t, "--bundle", arch); code != 0 || !res.AppUpdated {
		t.Fatalf("%d %+v", code, res)
	}
	if b, _ := os.ReadFile(filepath.Join(cur, "claude")); engineCurrent(r.tb, "claude") != sha || string(b) != string(neu) {
		t.Fatalf("current %s: %q", engineCurrent(r.tb, "claude"), b)
	}
	ents, _ := os.ReadDir(filepath.Join(r.tb.base, "app/engines/claude"))
	aside := 0
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), ".prune-") {
			if b, _ := os.ReadFile(filepath.Join(r.tb.base, "app/engines/claude", e.Name(), "claude")); string(b) == "damaged" {
				aside++
			}
		}
	}
	if aside != 1 {
		t.Fatalf("the damaged folder is not aside: %v", ents)
	}
}

// The real engines.sh with Codex: the archive must have the lock's sha256/size, the program unpacked from it the
// lock's memberSha256/memberSize; the host's cache is keyed and checked by the program's hash.
func TestEngineScriptCodexArchiveAndMember(t *testing.T) {
	script, _ := filepath.Abs("../../../scripts/linux/engines.sh")
	if _, err := os.Stat(script); err != nil {
		t.Skip("no scripts/linux/engines.sh")
	}
	if _, err := exec.LookPath("sha256sum"); err != nil {
		t.Skip("no sha256sum")
	}
	codex := fakeELF("codex 0.175.0")
	archive := codexTarGz(codex)
	src := filepath.Join(t.TempDir(), "codex.tar.gz")
	must(t, os.WriteFile(src, archive, 0o644))
	// download is the only network step: replaced by a copy of the local archive, its checks kept (sha256 and size)
	fetch := func(asha, msha string, msize int, member string) (string, error) {
		out := filepath.Join(t.TempDir(), "engine-codex")
		cmd := exec.Command("bash", "-c", `set -euo pipefail; source "$1"; shift
download() { cp "$SRC" "$4"; [ "$(sha256sum "$4" | cut -d' ' -f1)" = "$2" ] && [ "$(wc -c < "$4" | tr -d ' ')" = "$3" ] || { echo "archive does not match" >&2; exit 1; }; }
engine_fetch "$@"`, "x", script, "codex", runtime.GOARCH, asha, fmt.Sprint(len(archive)), "https://127.0.0.1:1/codex.tar.gz", member, msha, fmt.Sprint(msize), out)
		cmd.Env = append(os.Environ(), "SRC="+src, "ENGINE_CACHE="+t.TempDir())
		b, err := cmd.CombinedOutput()
		if err != nil {
			return "", fmt.Errorf("%v: %s", err, b)
		}
		got, _ := os.ReadFile(out)
		return string(got), nil
	}
	if got, err := fetch(sum256(archive), sum256(codex), len(codex), "codex-linux"); err != nil || got != string(codex) {
		t.Fatalf("%v %q", err, got)
	}
	// the archive's hash where the program's belongs (the bug this pin fixes): refused after unpacking
	if _, err := fetch(sum256(archive), sum256(archive), len(codex), "codex-linux"); err == nil || !strings.Contains(err.Error(), "memberSha256") {
		t.Fatalf("%v", err)
	}
	if _, err := fetch(sum256(codex), sum256(codex), len(codex), "codex-linux"); err == nil || !strings.Contains(err.Error(), "archive does not match") {
		t.Fatalf("%v", err)
	}
	if _, err := fetch(sum256(archive), sum256(codex), len(codex), "-codex-linux"); err == nil || !strings.Contains(err.Error(), "bad codex member") {
		t.Fatalf("%v", err)
	}
	// the host's cache: <program sha12>/codex, checked against memberSha256 (as a hosted tenant, through mycel-ctl)
	cache := t.TempDir()
	prev := engineCacheDir
	engineCacheDir = cache
	t.Cleanup(func() { engineCacheDir = prev })
	locks, err := parseEngineLock([]byte(engineLockJSON("2.1.333", fakeELF("c"), "0.175.0", codex)), runtime.GOARCH, nil)
	must(t, err)
	l := locks["codex"]
	l.URL = "https://127.0.0.1:1/codex.tar.gz"
	must(t, os.MkdirAll(filepath.Join(cache, "codex", sum256(codex)[:12]), 0o755))
	must(t, os.WriteFile(filepath.Join(cache, "codex", sum256(codex)[:12], "codex"), codex, 0o644))
	u := &updater{arch: runtime.GOARCH, in: &Install{AgentUser: "nobody"}}
	out := filepath.Join(t.TempDir(), "engine-codex")
	if err := u.fetchEngineScript(script, l, out); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(out); string(b) != string(codex) {
		t.Fatal("not the cached program")
	}
}

// current names the pin's folder, which is missing (dangling): the checked folder takes that name at once (nothing
// runs from a missing folder, so no quiet moment is needed), and the engine is in place.
func TestEngineDanglingCurrentIsRepaired(t *testing.T) {
	old := fakeELF("claude 2.1.305")
	r := newEngineRig(t, old, false)
	sha := engineCurrent(r.tb, "claude")
	must(t, os.RemoveAll(filepath.Join(r.tb.base, "app/engines/claude", sha)))
	// status: the folder name matches, the program is missing: not in place
	if s := engineStatuses(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH); len(s) != 1 || s[0].InPlace || !s[0].Broken || engineCheck(s) != "warn" || !strings.Contains(engineLine(s[0]), "BROKEN") {
		t.Fatalf("%+v", s)
	}
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, old, 0o600) }
	r.version = func(string) string { return "2.1.305" }
	r.busy = 2
	arch := r.archiveOf(t, "0.1.0", map[string]string{engineLockFile: engineLockJSON("2.1.305", old, "", nil)})
	code, res := r.update(t, "--bundle", arch, "--max-wait", "0")
	if code != 0 {
		t.Fatalf("%d %+v", code, res)
	}
	b, _ := os.ReadFile(filepath.Join(r.tb.base, "app/engines/claude/current/claude"))
	if engineCurrent(r.tb, "claude") != sha || string(b) != string(old) || r.fetched["claude"] != 1 {
		t.Fatalf("current %s %q fetched %v notes %q", engineCurrent(r.tb, "claude"), b, r.fetched, res.Notes)
	}
	if _, ok := readEngineState(r.tb.ctlEnv()).Engines["claude"]; ok {
		t.Fatal("a record for an engine in place")
	}
	if s := engineStatuses(r.tb.ctlEnv(), r.tb.install(t), runtime.GOARCH); len(s) != 1 || !s[0].InPlace {
		t.Fatalf("%+v", s)
	}
}

// A damaged current folder is exchanged only where the other flips happen: while answers run it waits (recorded), at
// the next quiet run it is exchanged.
func TestEngineDamagedCurrentWaitsForQuiet(t *testing.T) {
	old := fakeELF("claude 2.1.305")
	r := newEngineRig(t, old, false)
	sha := engineCurrent(r.tb, "claude")
	prog := filepath.Join(r.tb.base, "app/engines/claude", sha, "claude")
	must(t, os.WriteFile(prog, []byte("damaged"), 0o750))
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, old, 0o600) }
	r.version = func(string) string { return "2.1.305" }
	arch := r.archiveOf(t, "0.1.0", map[string]string{engineLockFile: engineLockJSON("2.1.305", old, "", nil)})
	r.busy = 2
	code, res := r.update(t, "--bundle", arch, "--max-wait", "0")
	if b, _ := os.ReadFile(prog); code != 0 || string(b) != "damaged" {
		t.Fatalf("exchanged while answers run: %d %q %+v", code, b, res)
	}
	if rec := readEngineState(r.tb.ctlEnv()).Engines["claude"]; rec.Result != "waiting" {
		t.Fatalf("%+v", rec)
	}
	// still busy at the next runs: the staged folder (.stage-<sha12>, root's own name that prune.ts leaves) is checked
	// and used again, never fetched again
	if _, err := os.Stat(filepath.Join(r.tb.base, "app/engines/claude", ".stage-"+sha, "claude")); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if code, res = r.update(t, "--bundle", arch, "--max-wait", "0"); code != 0 {
			t.Fatalf("%d %+v", code, res)
		}
	}
	if b, _ := os.ReadFile(prog); r.fetched["claude"] != 1 || string(b) != "damaged" {
		t.Fatalf("fetched %v, current %q", r.fetched, b)
	}
	ents, _ := os.ReadDir(filepath.Join(r.tb.base, "app/engines/claude"))
	if len(ents) != 3 { // <sha12>, current, .stage-<sha12>
		t.Fatalf("folders: %v", ents)
	}
	r.busy = 0
	code, res = r.update(t, "--bundle", arch)
	if b, _ := os.ReadFile(filepath.Join(r.tb.base, "app/engines/claude/current/claude")); code != 0 || engineCurrent(r.tb, "claude") != sha || string(b) != string(old) {
		t.Fatalf("%d %q %+v", code, b, res)
	}
	if !strings.Contains(strings.Join(res.Notes, "\n"), "installed again, the damaged folder put aside") {
		t.Fatalf("notes %q", res.Notes)
	}
	if _, ok := readEngineState(r.tb.ctlEnv()).Engines["claude"]; ok {
		t.Fatal("the record stays")
	}
	// the damaged folder is aside for prune.ts, no staged folder stays
	if _, err := os.Stat(filepath.Join(r.tb.base, "app/engines/claude", ".stage-"+sha)); err == nil {
		t.Fatal("a staged folder stays after the exchange")
	}
}

// waitingDamaged: a rig whose current (<sha12>) is damaged and whose fetched engine waits staged (answers ran)
func waitingDamaged(t *testing.T) (*engineRig, string, string, []byte) {
	old := fakeELF("claude 2.1.305")
	r := newEngineRig(t, old, false)
	sha := engineCurrent(r.tb, "claude")
	must(t, os.WriteFile(filepath.Join(r.tb.base, "app/engines/claude", sha, "claude"), []byte("damaged"), 0o750))
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, old, 0o600) }
	r.version = func(string) string { return "2.1.305" }
	arch := r.archiveOf(t, "0.1.0", map[string]string{engineLockFile: engineLockJSON("2.1.305", old, "", nil)})
	r.busy = 2
	if code, res := r.update(t, "--bundle", arch, "--max-wait", "0"); code != 0 || r.fetched["claude"] != 1 {
		t.Fatalf("%d %+v", code, res)
	}
	r.busy = 0
	return r, sha, arch, old
}

// A staged folder under #1476's name .prune-<sha12> (prune.ts's TRASH pattern, which prune removes in place by path)
// is claimed by a rename before it is read: prune's removal by the old path then removes nothing of it.
func TestEngineStagedClaimBeforePrune(t *testing.T) {
	r, sha, arch, old := waitingDamaged(t)
	dir := filepath.Join(r.tb.base, "app/engines/claude")
	must(t, os.Rename(filepath.Join(dir, ".stage-"+sha), filepath.Join(dir, ".prune-"+sha)))
	engineAfterClaim = func(string) {
		// prune.ts, after its last check, removes the trash folder by its path
		_ = os.RemoveAll(filepath.Join(dir, ".prune-"+sha))
	}
	t.Cleanup(func() { engineAfterClaim = nil })
	code, res := r.update(t, "--bundle", arch)
	b, _ := os.ReadFile(filepath.Join(dir, "current", "claude"))
	if code != 0 || engineCurrent(r.tb, "claude") != sha || string(b) != string(old) || r.fetched["claude"] != 1 {
		t.Fatalf("%d current %s %q fetched %v %+v", code, engineCurrent(r.tb, "claude"), b, r.fetched, res)
	}
}

// prune.ts removed the program before root's claim (a half-removed trash folder): after the claim its program is not the
// pin, so it is put aside, never promoted, and the engine is fetched again.
func TestEngineStagedEmptiedByPruneIsNotPromoted(t *testing.T) {
	r, sha, arch, old := waitingDamaged(t)
	dir := filepath.Join(r.tb.base, "app/engines/claude")
	must(t, os.Rename(filepath.Join(dir, ".stage-"+sha), filepath.Join(dir, ".prune-"+sha)))
	must(t, os.Remove(filepath.Join(dir, ".prune-"+sha, "claude")))
	code, res := r.update(t, "--bundle", arch)
	b, _ := os.ReadFile(filepath.Join(dir, "current", "claude"))
	if code != 0 || engineCurrent(r.tb, "claude") != sha || string(b) != string(old) || r.fetched["claude"] != 2 {
		t.Fatalf("%d current %s %q fetched %v %+v", code, engineCurrent(r.tb, "claude"), b, r.fetched, res)
	}
	// the emptied folder went aside (prune.ts's TRASH pattern), no staged folder stays
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), ".stage-") {
			t.Fatalf("a staged folder stays: %v", ents)
		}
	}
}

// staged folders never pile up: one of an older pin goes aside at the next run; the pin's own goes once in place
func TestEngineStagedFoldersAreTidied(t *testing.T) {
	old := fakeELF("claude 2.1.305")
	r := newEngineRig(t, old, false)
	dir := filepath.Join(r.tb.base, "app/engines/claude")
	sha := engineCurrent(r.tb, "claude")
	for _, n := range []string{".stage-aaaaaaaaaaaa", ".stage-" + sha} {
		must(t, os.MkdirAll(filepath.Join(dir, n), 0o750))
	}
	arch := r.archiveOf(t, "0.1.0", map[string]string{engineLockFile: engineLockJSON("2.1.305", old, "", nil)})
	if code, res := r.update(t, "--bundle", arch); code != 0 {
		t.Fatalf("%d %+v", code, res)
	}
	ents, _ := os.ReadDir(dir)
	aside := 0
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), ".stage-") {
			t.Fatalf("a staged folder stays: %v", ents)
		}
		if strings.HasPrefix(e.Name(), ".prune-") {
			aside++
		}
	}
	if aside != 2 || r.fetched["claude"] != 0 {
		t.Fatalf("aside %d fetched %v: %v", aside, r.fetched, ents)
	}
}

// flipEngine: the new link gets the installer's owner through an O_PATH fd and replaces current
func TestFlipEngineOwnsTheLink(t *testing.T) {
	d := t.TempDir()
	must(t, os.Mkdir(filepath.Join(d, "aaaaaaaaaaaa"), 0o750))
	must(t, os.Symlink("bbbbbbbbbbbb", filepath.Join(d, "current")))
	nfd, err := unix.Open(d, engDirFlags, 0)
	must(t, err)
	defer unix.Close(nfd)
	must(t, flipEngine(nfd, "aaaaaaaaaaaa", account{os.Getuid(), os.Getgid()}))
	if tgt, _ := os.Readlink(filepath.Join(d, "current")); tgt != "aaaaaaaaaaaa" {
		t.Fatalf("current -> %q", tgt)
	}
	var st unix.Stat_t
	must(t, unix.Lstat(filepath.Join(d, "current"), &st))
	if st.Mode&unix.S_IFMT != unix.S_IFLNK || int(st.Uid) != os.Getuid() {
		t.Fatalf("mode %o uid %d", st.Mode, st.Uid)
	}
	if _, err := os.Lstat(filepath.Join(d, ".current-update")); err == nil {
		t.Fatal("the temporary link stays")
	}
}

// The server account owns app/engines: a huge sparse file where root hashes (current/<name>, <sha12>/<name>, the
// staged folder) is rejected by its size before any byte is read, so an update is not stalled for hours.
func TestEngineHugeSparseFileIsNotHashed(t *testing.T) {
	old, neu := fakeELF("claude 2.1.305"), fakeELF("claude 2.1.333")
	r := newEngineRig(t, old, false)
	dir := filepath.Join(r.tb.base, "app/engines/claude")
	sha := sum256(neu)[:12]
	must(t, os.MkdirAll(filepath.Join(dir, sha), 0o750))
	f, err := os.Create(filepath.Join(dir, sha, "claude"))
	must(t, err)
	if err := f.Truncate(1 << 40); err != nil { // 1 TiB, sparse
		f.Close()
		t.Skipf("no sparse 1 TiB file here: %v", err)
	}
	f.Close()
	nfd, err := unix.Open(dir, engDirFlags, 0)
	must(t, err)
	start := time.Now()
	got := engineFileSum(nfd, sha, "claude", int64(len(neu)))
	unix.Close(nfd)
	if got != "" || time.Since(start) > time.Second {
		t.Fatalf("%q after %v", got, time.Since(start))
	}
	// a whole run: the sparse folder is not the pin, the engine is fetched and put in its place
	r.fetch = func(l engineLock, out string) error { return os.WriteFile(out, neu, 0o600) }
	r.version = func(string) string { return "2.1.333" }
	arch := r.archiveOf(t, "0.2.0", map[string]string{engineLockFile: engineLockJSON("2.1.333", neu, "", nil)})
	start = time.Now()
	if code, res := r.update(t, "--bundle", arch); code != 0 || !res.AppUpdated {
		t.Fatalf("%d %+v", code, res)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "current", "claude")); string(b) != string(neu) || time.Since(start) > 30*time.Second {
		t.Fatalf("current %q after %v", b, time.Since(start))
	}
}

// sumExact reads no more than size+1 bytes: a file that grows after its size was checked (an endless reader here) is
// rejected without being read to its end; a short one too
func TestSumExactIsBounded(t *testing.T) {
	b := []byte("engine")
	if sumExact(bytes.NewReader(b), int64(len(b))) != sum256(b) {
		t.Fatal("the exact file")
	}
	r := &countingReader{}
	if sumExact(r, 6) != "" || r.n > 7 {
		t.Fatalf("a growing file: read %d bytes", r.n)
	}
	if sumExact(bytes.NewReader(b), 7) != "" || sumExact(bytes.NewReader(b), 0) != "" {
		t.Fatal("a short file or no size")
	}
}

// countingReader: endless bytes, counted
type countingReader struct{ n int64 }

func (c *countingReader) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 'x'
	}
	c.n += int64(len(p))
	return len(p), nil
}

// tidyStaged reads at most engineTidyMax names per run (the folder is the server account's): the rest waits for a
// later run
func TestTidyStagedIsBounded(t *testing.T) {
	d := t.TempDir()
	for i := 0; i < 20; i++ {
		must(t, os.Mkdir(filepath.Join(d, fmt.Sprintf(".stage-%012x", i)), 0o750))
	}
	prev := engineTidyMax
	engineTidyMax = 5
	t.Cleanup(func() { engineTidyMax = prev })
	nfd, err := unix.Open(d, engDirFlags, 0)
	must(t, err)
	defer unix.Close(nfd)
	count := func() (stage, aside int) {
		ents, _ := os.ReadDir(d)
		for _, e := range ents {
			if strings.HasPrefix(e.Name(), ".stage-") {
				stage++
			} else if strings.HasPrefix(e.Name(), ".prune-") {
				aside++
			}
		}
		return
	}
	tidyStaged(nfd, "")
	if st, as := count(); st != 15 || as != 5 {
		t.Fatalf("staged %d aside %d", st, as)
	}
	engineTidyMax = 4096
	tidyStaged(nfd, "")
	if st, as := count(); st != 0 || as != 20 {
		t.Fatalf("staged %d aside %d", st, as)
	}
}
