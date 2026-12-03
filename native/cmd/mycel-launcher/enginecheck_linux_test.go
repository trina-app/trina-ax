package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// checkInstall: <base>/app/versions/<v>/native/mycel-bridge behind app/current, the launcher flags pointed at it, and
// the agent root. bridge is the program copied in as the bridge.
func checkInstall(t *testing.T, bridge string) (base, versionDir string) {
	t.Helper()
	base = t.TempDir()
	versionDir = filepath.Join(base, "app", "versions", "0.5.7")
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(filepath.Join(versionDir, "native"), 0o755))
	b, err := os.ReadFile(bridge)
	must(err)
	must(os.WriteFile(filepath.Join(versionDir, "native", "mycel-bridge"), b, 0o755))
	must(os.Symlink(filepath.Join("versions", "0.5.7"), filepath.Join(base, "app", "current")))
	must(os.MkdirAll(filepath.Join(base, "agent"), 0o700))
	saved := struct {
		bridge, agent, bwrap, helper, etc, ca, sock, landlock string
		port                                                  int
		lxBwrap                                               bool
		libs                                                  []libMount
		usrLib64                                              bool
	}{*bridgePath, *agentRoot, *bwrapBin, *sandboxHelper, *sandboxEtc, *caBundle, *toolsSock, *landlockMode, *proxyPort, lx.bwrap, lx.libs, lx.usrLib64}
	t.Cleanup(func() {
		*bridgePath, *agentRoot, *bwrapBin, *sandboxHelper, *sandboxEtc, *caBundle, *toolsSock, *landlockMode = saved.bridge, saved.agent, saved.bwrap, saved.helper, saved.etc, saved.ca, saved.sock, saved.landlock
		*proxyPort, lx.bwrap, lx.libs, lx.usrLib64 = saved.port, saved.lxBwrap, saved.libs, saved.usrLib64
	})
	*bridgePath = filepath.Join(base, "app", "current", "native", "mycel-bridge")
	*agentRoot = filepath.Join(base, "agent")
	lx.bwrap = false
	return base, versionDir
}

// folders 0750, files 0640, the bridge too. The test runs as one account, so a lost execute right stands for what the
// engine account met on 2026-11-16 (a folder of another account it could not enter); that view is in the bootstrap's
// test (mycel-bootstrap/enginecheck_test.go) and in docker/test.sh with the real accounts.
func breakModes(t *testing.T, dir string) {
	t.Helper()
	err := filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return os.Chmod(p, 0o750)
		}
		return os.Chmod(p, 0o640)
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = filepath.WalkDir(dir, func(p string, d os.DirEntry, _ error) error { return os.Chmod(p, 0o755) })
	})
}

// Linux without bwrap (--sandbox none): the bridge is started directly, as a turn does. A good version passes, one
// whose files lost their modes fails with the reason, and the check folder is gone afterwards.
func TestEngineCheckDirect(t *testing.T) {
	_, vdir := checkInstall(t, "/bin/true")
	if skipped, err := engineCheck(); err != nil || skipped != "" {
		t.Fatalf("good version: %q %v", skipped, err)
	}
	if _, err := os.Stat(filepath.Join(*agentRoot, checkFolderName)); !os.IsNotExist(err) {
		t.Fatalf("check folder left behind: %v", err)
	}
	breakModes(t, vdir)
	_, err := engineCheck()
	var ve versionError
	if !errors.As(err, &ve) || !strings.Contains(strings.ToLower(err.Error()), "permission denied") {
		t.Fatalf("0750/0640 version: %T %v", err, err)
	}
	if a := checkAnswer("", err); a["ok"] != false {
		t.Fatalf("answer %v", a)
	}
	// a request for the check folder is never a chat
	if _, err := chatFolder(checkFolderName); err == nil {
		t.Fatal("the check folder is a chat folder")
	}
}

// --sandbox bwrap: the real bubblewrap launch of a turn (buildBwrapArgs, mycel-sandbox exec) with the real bridge.
// Runs where unprivileged bubblewrap works (CI's Linux job allows it); skipped elsewhere.
func TestEngineCheckBwrap(t *testing.T) {
	bw, err := exec.LookPath("bwrap")
	if err != nil {
		t.Skip("no bwrap")
	}
	// the namespaces of the launch below (no network namespace: --proxy-port 0)
	probe := []string{"--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--disable-userns", "--ro-bind", "/", "/", "true"}
	if out, err := exec.Command(bw, probe...).CombinedOutput(); err != nil {
		t.Skipf("unprivileged bwrap does not work here: %v %s", err, out)
	}
	bin := t.TempDir()
	for _, c := range []string{"mycel-bridge", "mycel-sandbox"} {
		b := exec.Command("go", "build", "-o", filepath.Join(bin, c), "../"+c)
		b.Env = append(os.Environ(), "CGO_ENABLED=0")
		if out, err := b.CombinedOutput(); err != nil {
			t.Fatalf("build %s: %v %s", c, err, out)
		}
	}
	base, vdir := checkInstall(t, filepath.Join(bin, "mycel-bridge"))
	etc := filepath.Join(base, "root", "sandbox-etc")
	if err := os.MkdirAll(filepath.Join(etc, "empty.d"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"passwd", "group", "hosts", "nsswitch.conf", "empty", "ca.pem"} {
		if err := os.WriteFile(filepath.Join(etc, f), nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	sock := filepath.Join(base, "tools.sock")
	if err := os.WriteFile(sock, nil, 0o600); err != nil { // bound only; nothing connects in the check
		t.Fatal(err)
	}
	*bwrapBin, *sandboxHelper, *sandboxEtc, *caBundle, *toolsSock = bw, filepath.Join(bin, "mycel-sandbox"), etc, filepath.Join(etc, "ca.pem"), sock
	*landlockMode, *proxyPort = "best-effort", 0
	lx.bwrap = true
	lx.libs, lx.usrLib64 = hostLibMounts()

	if skipped, err := engineCheck(); err != nil || skipped != "" {
		t.Fatalf("good version: %q %v", skipped, err)
	}
	breakModes(t, vdir)
	_, err = engineCheck()
	var ve versionError
	if !errors.As(err, &ve) {
		t.Fatalf("0750/0640 version: %T %v", err, err)
	}
	t.Logf("0750/0640 version: %v", err)
}

// fakeBwrap: a bwrap that prints msg and exits 1 (the real one, broken in the way msg says)
func fakeBwrap(t *testing.T, base, msg string) {
	t.Helper()
	p := filepath.Join(base, "fake-bwrap")
	if err := os.WriteFile(p, []byte("#!/bin/sh\necho \""+msg+"\" >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	*bwrapBin, *sandboxHelper, *sandboxEtc, *caBundle, *toolsSock = p, "/x/mycel-sandbox", "/x/sandbox-etc", "/x/ca.pem", "/x/tools.sock"
	*landlockMode, *proxyPort = "required", 0
	lx.bwrap = true
	lx.libs, lx.usrLib64 = hostLibMounts()
}

// Only a failure about the version's own files rolls back. A fault of this machine (bwrap broken by an OS upgrade or
// AppArmor, the helper, Landlock gone) breaks the version before as well: kept, marked hostProblem for the warning.
func TestEngineCheckHostFaultIsNotTheVersions(t *testing.T) {
	for _, c := range []struct {
		name, msg string
		version   bool
	}{
		{"uid map refused", "bwrap: setting up uid map: Permission denied", false},
		{"helper missing", "bwrap: Can't find source path /x/mycel-sandbox: No such file or directory", false},
		{"no Landlock", "mycel-sandbox: landlock required: this kernel has no Landlock", false},
		{"bridge unreachable", "bwrap: Can't find source path @BRIDGE@: Permission denied", true},
		{"version folder", "bwrap: Can't find source path @VERSION@/native: Permission denied", true},
	} {
		t.Run(c.name, func(t *testing.T) {
			base, vdir := checkInstall(t, "/bin/true")
			msg := strings.NewReplacer("@BRIDGE@", *bridgePath, "@VERSION@", vdir).Replace(c.msg)
			fakeBwrap(t, base, msg)
			_, err := engineCheck()
			if err == nil {
				t.Fatal("passed")
			}
			a := checkAnswer("", err)
			if c.version {
				if a["ok"] != false || !strings.Contains(a["error"].(string), "Permission denied") {
					t.Fatalf("answer %v", a)
				}
				return
			}
			if a["ok"] != true || a["hostProblem"] != true || !strings.Contains(a["skipped"].(string), msg) {
				t.Fatalf("answer %v", a)
			}
		})
	}
}

// A launch that does not end in time (a loaded machine) is no proof against the version: skipped, not a host problem.
func TestEngineCheckTimeoutIsSkipped(t *testing.T) {
	slow := filepath.Join(t.TempDir(), "slow")
	if err := os.WriteFile(slow, []byte("#!/bin/sh\nexec sleep 30\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	checkInstall(t, slow)
	saved := engineCheckTimeout
	engineCheckTimeout = 200 * time.Millisecond
	t.Cleanup(func() { engineCheckTimeout = saved })
	began := time.Now()
	_, err := engineCheck()
	if took := time.Since(began); took > 10*time.Second {
		t.Fatalf("not stopped: %v", took)
	}
	a := checkAnswer("", err)
	if a["ok"] != true || a["hostProblem"] != nil || !strings.Contains(fmt.Sprint(a["skipped"]), "did not end within 200ms") {
		t.Fatalf("answer %v (%v)", a, err)
	}
}

// The check also starts every allowed engine with --version (docs/decisions/20261203-engines-follow-kit.md): one that
// prints a version passes, one that exits non-zero or hangs fails in fixed words (never its output), in parallel and
// within the limit each; the answer carries them only when the bridge's own launch worked.
func TestEngineCheckRunsTheEngines(t *testing.T) {
	checkInstall(t, "/bin/true")
	dir := t.TempDir()
	write := func(name, body string) string {
		p := filepath.Join(dir, name, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
		return p
	}
	saved := allowCmd
	t.Cleanup(func() { allowCmd = saved })
	prevTimeout := engineCheckTimeout
	t.Cleanup(func() { engineCheckTimeout = prevTimeout })
	engineCheckTimeout = 2 * time.Second

	allowCmd = multi{write("claude", `[ "$1" = --version ] && [ "$DISABLE_AUTOUPDATER" = 1 ] && echo "2.1.340 (Claude Code)"`), write("codex", `echo "secret sk-ant-planted" >&2; exit 1`)}
	ran, failed := runEngineVersions()
	if len(ran) != 2 || failed["claude"] != "" || failed["codex"] != "--version failed (exit status 1)" {
		t.Fatalf("ran %v failed %v", ran, failed)
	}
	a := engineAnswer(checkAnswer("", nil), "", nil, ran, failed)
	if a["ok"] != true || a["engineErrors"] == nil || strings.Contains(fmt.Sprint(a), "sk-ant") {
		t.Fatalf("answer %v", a)
	}
	// the sandbox itself failed (the machine's problem): the engines' failures prove nothing and are left out
	if a := engineAnswer(checkAnswer("", errors.New("bwrap: setting up uid map: Permission denied")), "", errors.New("x"), ran, failed); a["engineErrors"] != nil {
		t.Fatalf("answer %v", a)
	}
	// two hanging engines end within one limit (in parallel), not two
	allowCmd = multi{write("claude", "sleep 30"), write("codex", "sleep 30")}
	start := time.Now()
	_, failed = runEngineVersions()
	if took := time.Since(start); took > 2*engineCheckTimeout || !strings.Contains(failed["claude"], "did not end within") || !strings.Contains(failed["codex"], "did not end within") {
		t.Fatalf("took %v failed %v", took, failed)
	}
	// a program that prints no version fails too; the check folders are gone afterwards
	allowCmd = multi{write("claude", "echo hello")}
	if _, failed = runEngineVersions(); failed["claude"] != "--version printed no version" {
		t.Fatalf("%v", failed)
	}
	if _, err := os.Stat(filepath.Join(*agentRoot, checkFolderName+"-claude")); !os.IsNotExist(err) {
		t.Fatalf("check folder left behind: %v", err)
	}
	if _, err := chatFolder(checkFolderName + "-codex"); err == nil {
		t.Fatal("an engine's check folder is a chat folder")
	}
}
