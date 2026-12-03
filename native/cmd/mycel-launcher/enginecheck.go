// Engine check after an update (QA TC-3523, docs/decisions/20261116-post-update-engine-check.md), only from the server
// uid like every request:
//
//	{"op":"sandbox-check"} -> {"ev":"sandbox-check","ok":true}
//	                          {"ev":"sandbox-check","ok":true,"skipped":"<why nothing was run>"}
//	                          {"ev":"sandbox-check","ok":true,"skipped":"<what failed>","hostProblem":true}
//	                          {"ev":"sandbox-check","ok":false,"error":"<what failed>"}
//	  and, on Linux when the bridge's launch worked: "engines":["claude",...] (the engines started with --version) and
//	  "engineErrors":{"claude":"<fixed words>"} for those that failed (never their output)
//
// ok:false only when the failure is about the version's own files (versionFault): the bootstrap rolls back only then.
// A fault of this machine (bwrap, the sandbox helper, sandbox-etc, Landlock) breaks the version before as well, so it is
// "hostProblem" (kept, shown as a warning); a launch that does not end in time is skipped (a loaded machine).
//
// The bootstrap asks this when a new version answers /api/health, before it keeps the version: on 2026-11-16 an update
// left the new version folder 0750/0640, the engine account could not reach native/mycel-bridge, and every answer
// failed ("bwrap: Can't find source path …: Permission denied") while /api/health said ok. The check starts the engine's
// launch exactly as a turn does (turnEnv.command: on Linux the bubblewrap argv of buildBwrapArgs and mycel-sandbox
// exec), as this account, with the bridge of the version app/current points to now as the program and "-h" as its
// argument: every bridge version prints its usage and exits 0 on it (Go's flag package), so the check also holds for a
// switch back to an older version. No turn slot, cgroup or firewall check is taken: what an update can break is the
// version's files, and a turn runs those checks itself.
package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"
)

// checkFolderName: the working folder of the check, directly under the agent root (never a chat id: reservedAgentNames)
const checkFolderName = "sandbox-check"

// engineCheckTimeout: a launch that does not end within this time fails the check (tests make it short)
var engineCheckTimeout = 15 * time.Second

// one check at a time: they share the check folder
var engineCheckMu sync.Mutex

// sandboxCheckOpMu: one whole check at a time (every request shares the bridge's and the engines' check folders: a
// second request while one runs waits for it)
var sandboxCheckOpMu sync.Mutex

func sandboxCheckOp(o *out) {
	sandboxCheckOpMu.Lock()
	defer sandboxCheckOpMu.Unlock()
	// the bridge and every allowed engine at once (each has its own folder and limit): the bootstrap waits 45 s for
	// the answer, and three launches one after the other could take that (docs/decisions/20261203-engines-follow-kit.md)
	var engines map[string]string
	var ran []string
	done := make(chan struct{})
	if checkEnginesToo {
		go func() { ran, engines = runEngineVersions(); close(done) }()
	} else {
		close(done)
	}
	skipped, err := engineCheck()
	<-done
	o.send(engineAnswer(checkAnswer(skipped, err), skipped, err, ran, engines))
}

// engineAnswer adds the engines' results to the answer, only when the sandbox itself worked for the bridge (a broken
// sandbox fails every engine too, and that is the machine's problem, not a new engine's)
func engineAnswer(a map[string]any, skipped string, err error, ran []string, engines map[string]string) map[string]any {
	if err == nil && skipped == "" && len(ran) > 0 {
		a["engines"] = ran
		if len(engines) > 0 {
			a["engineErrors"] = engines
		}
	}
	return a
}

// runEngineVersions starts every --allow-cmd engine with --version through the turn's launch (the sandbox of a turn,
// DISABLE_AUTOUPDATER=1, no turn token), in parallel, each in its own check folder and within engineCheckTimeout.
// A new engine that cannot start (a broken build, a loader it does not find) fails here instead of in every answer.
// Returns the engines started and those that failed, in fixed words: the engine's output is never kept.
func runEngineVersions() ([]string, map[string]string) {
	bridge, err := filepath.EvalSymlinks(*bridgePath)
	if err != nil {
		return nil, nil // the bridge check says what is wrong
	}
	var mu sync.Mutex
	var wg sync.WaitGroup
	var ran []string
	failed := map[string]string{}
	for _, c := range allowCmd {
		name := filepath.Base(c)
		if !engineCheckNames[name] {
			continue
		}
		ran = append(ran, name)
		wg.Add(1)
		go func(c, name string) {
			defer wg.Done()
			if why := runEngineVersion(c, name, bridge); why != "" {
				mu.Lock()
				failed[name] = why
				mu.Unlock()
			}
		}(c, name)
	}
	wg.Wait()
	return ran, failed
}

// engineCheckNames: the engines the check starts, each with its folder <agent root>/sandbox-check-<name>
var engineCheckNames = map[string]bool{"claude": true, "codex": true}

// versionLine: a version the engine printed (claude "2.1.340 (Claude Code)", codex "codex-cli 0.172.0")
var versionLine = regexp.MustCompile(`[0-9]+\.[0-9]+\.[0-9]+`)

func runEngineVersion(cmdPath, name, bridge string) string {
	dir := filepath.Join(filepath.Clean(*agentRoot), checkFolderName+"-"+name)
	if err := os.RemoveAll(dir); err != nil {
		return "its check folder could not be made"
	}
	if err := os.Mkdir(dir, 0o700); err != nil {
		return "its check folder could not be made"
	}
	defer os.RemoveAll(dir)
	t := checkTurnEnv(dir, bridge)
	cmd, cleanup, err := t.command(cmdPath, []string{"--version"}, dir, dir)
	if err != nil {
		return "it could not be started in the turn sandbox"
	}
	defer cleanup()
	cmd.Dir = dir
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + dir, "LANG=C.UTF-8", "DISABLE_AUTOUPDATER=1"}
	cmd.SysProcAttr = t.procAttr()
	var outBuf tailBuffer
	cmd.Stdout, cmd.Stderr = &outBuf, &outBuf
	if err := cmd.Start(); err != nil {
		return "it could not be started in the turn sandbox"
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err = <-done:
	case <-time.After(engineCheckTimeout):
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		<-done
		return fmt.Sprintf("--version did not end within %v", engineCheckTimeout)
	}
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return fmt.Sprintf("--version failed (exit status %d)", ee.ExitCode())
		}
		return "--version failed"
	}
	if !versionLine.MatchString(outBuf.all()) {
		return "--version printed no version"
	}
	return ""
}

// checkAnswer is the request's answer for engineCheck's result
func checkAnswer(skipped string, err error) map[string]any {
	var ve versionError
	var to timeoutError
	switch {
	case errors.As(err, &ve):
		// the version's own files: the only answer that makes the bootstrap roll back
		return map[string]any{"ev": "sandbox-check", "ok": false, "error": ve.Error()}
	case errors.As(err, &to):
		// a loaded machine: no proof against the version, and nothing for an administrator to fix
		return map[string]any{"ev": "sandbox-check", "ok": true, "skipped": to.Error()}
	case err != nil:
		// this machine's problem (bwrap after an OS upgrade or AppArmor, root/mycel-sandbox, sandbox-etc, Landlock
		// gone, the agent root): the version before has it too, so going back would not help and the update would
		// be tried again and again. Kept, and the bootstrap records it for Admin › System as a warning.
		return map[string]any{"ev": "sandbox-check", "ok": true, "skipped": err.Error(), "hostProblem": true}
	case skipped != "":
		return map[string]any{"ev": "sandbox-check", "ok": true, "skipped": skipped}
	default:
		return map[string]any{"ev": "sandbox-check", "ok": true}
	}
}

// runEngineCheck starts the bridge of app/current through the turn's launch code in a fresh check folder and waits for
// it. The error names what failed in the words of the program that failed (bwrap, mycel-sandbox or the bridge); it is a
// versionError only when that is about the version's own files (versionFault), a timeoutError when the launch did not
// end in time, else the machine's problem.
func runEngineCheck() error {
	engineCheckMu.Lock()
	defer engineCheckMu.Unlock()
	// resolved now, like a turn: an app-only update switches app/current under a running launcher
	bridge, err := filepath.EvalSymlinks(*bridgePath)
	if err != nil {
		// app/current or a folder of the version the engine account cannot enter (2026-11-16: 0750)
		return versionError{fmt.Sprintf("the engine account cannot reach %s: %v", *bridgePath, err)}
	}
	dir := filepath.Join(filepath.Clean(*agentRoot), checkFolderName)
	if err := os.RemoveAll(dir); err != nil {
		return folderError{err}
	}
	if err := os.Mkdir(dir, 0o700); err != nil {
		return folderError{err}
	}
	defer os.RemoveAll(dir)
	t := checkTurnEnv(dir, bridge)
	cmd, cleanup, err := t.command(bridge, []string{"-h"}, dir, dir)
	if err != nil {
		return classify(err.Error(), bridge)
	}
	defer cleanup()
	cmd.Dir = dir
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + dir, "LANG=C.UTF-8"}
	cmd.SysProcAttr = t.procAttr()
	var outBuf tailBuffer
	cmd.Stdout, cmd.Stderr = &outBuf, &outBuf
	if err := cmd.Start(); err != nil {
		return classify(fmt.Sprintf("cannot start %s: %v", cmd.Path, err), bridge)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err = <-done:
	case <-time.After(engineCheckTimeout):
		_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		<-done
		return timeoutError{engineCheckTimeout}
	}
	if err != nil {
		msg := err.Error()
		if last := outBuf.last(); last != "" {
			msg = fmt.Sprintf("%s (%v)", last, err)
		}
		// the whole output decides, not only its last line
		if versionFault(outBuf.all()+"\n"+msg, bridge) {
			return versionError{msg}
		}
		return errors.New(msg)
	}
	return nil
}

func classify(msg, bridge string) error {
	if versionFault(msg, bridge) {
		return versionError{msg}
	}
	return errors.New(msg)
}

// versionFault: the failure names the version's own files, app/current/… (the configured bridge path) or
// app/versions/<v>/… (where it resolves). bwrap ("Can't find source path …/native/mycel-bridge: Permission denied"),
// mycel-sandbox ("exec …/mycel-bridge: permission denied") and the ELF check name the path they failed on; a host
// fault (bwrap itself, the helper, sandbox-etc, the CA file, Landlock or seccomp missing) names none of these.
func versionFault(text, bridge string) bool {
	for _, p := range versionPaths(bridge) {
		if strings.Contains(text, p) {
			return true
		}
	}
	return false
}

// versionPaths: the version folder the bridge resolves to (…/versions/<v>, two levels above native/mycel-bridge) and
// the folder app/current names (two levels above the configured bridge path), each with a trailing separator
func versionPaths(bridge string) []string {
	var out []string
	for _, b := range []string{filepath.Clean(bridge), filepath.Clean(*bridgePath)} {
		if v := filepath.Dir(filepath.Dir(b)); v != "/" && v != "." {
			out = append(out, v+string(filepath.Separator))
		}
	}
	return out
}

// versionError: the engine account cannot use the version's own files; the version must not stay
type versionError struct{ msg string }

func (v versionError) Error() string { return v.msg }

// timeoutError: the launch did not end in time (a loaded machine); no proof against the version
type timeoutError struct{ d time.Duration }

func (t timeoutError) Error() string {
	return fmt.Sprintf("the engine sandbox did not end within %v", t.d)
}

// folderError: the check folder could not be made (the agent root's problem, not the version's)
type folderError struct{ err error }

func (f folderError) Error() string { return "the check folder could not be made: " + f.err.Error() }

// tailBuffer keeps the last 2 KiB written (the check's output: bwrap's or mycel-sandbox's message, the bridge's usage)
type tailBuffer struct {
	mu sync.Mutex
	b  []byte
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.b = append(t.b, p...)
	if len(t.b) > 2048 {
		t.b = t.b[len(t.b)-2048:]
	}
	return len(p), nil
}

// all: everything kept
func (t *tailBuffer) all() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.b)
}

// last: the last non-empty line, at most 300 bytes
func (t *tailBuffer) last() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	lines := strings.Split(string(bytes.TrimSpace(t.b)), "\n")
	s := strings.TrimSpace(lines[len(lines)-1])
	if len(s) > 300 {
		s = s[:300]
	}
	return s
}
