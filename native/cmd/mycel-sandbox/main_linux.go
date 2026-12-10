//go:build linux

// mycel-sandbox: the last step before an engine (or a converter) runs (linux-runtime spec 3.3.4, 3.8.2).
//
//	mycel-sandbox exec   [--landlock MODE] [--exec-allow PATH]... [--allow-listen] [--net-proxy PORT] -- PROG ARGS...
//	mycel-sandbox cgexec [--cgroup DIR] [--oom-score-adj N] [--rlimit-cpu SEC] [--rlimit-fsize BYTES] [--rlimit-nofile N] -- PROG ARGS...
//	mycel-sandbox port-forward --cgroup DIR|--pid N --port N --socket PATH
//	mycel-sandbox port-bridge --cgroup DIR --port N --socket PATH
//	mycel-sandbox probe
//
// exec runs INSIDE bwrap (bind-mounted at /.sbx/mycel-sandbox, read-only): Landlock and seccomp must come after bwrap
// has built its mounts (a Landlock domain that handles file access forbids mount, and our seccomp filter refuses it),
// so bwrap starts this helper and the helper restricts itself and execve()s the engine. The pid stays the same, so
// the engine keeps the session and process group the launcher reports (D7). The helper itself is not in the Landlock
// execute list: the engine cannot run it again.
//
// cgexec runs OUTSIDE bwrap for converters started by the server: it moves itself into the converter cgroup and sets
// rlimits, then execs bwrap; every converter process is born inside the limits.
//
// exec --net-proxy gives the engine its own network namespace with the model proxy forwarded (netns_linux.go; the
// forwarder is the internal command `forward`).
//
// port-forward serves a dev server of a dev environment run on a unix socket, for the preview (portfwd_linux.go).
//
// port-bridge listens on a port in another run's network namespace and copies to such a socket: a later command of a
// chat reaches the chat's own dev server (portbridge_linux.go).
//
// probe prints what this kernel offers (launcher status, diagnostics).
//
// Every failure before the final execve exits 70 with "mycel-sandbox: <reason>" on stderr; the launcher reports it as
// sandbox_failed (fail closed: the engine never runs with less isolation than asked for).
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
	"mycel/native/internal/landlock"
	"mycel/native/internal/seccomp"
)

// ExitFailed is the exit code of every refusal (spec 3.3.4).
const ExitFailed = 70

// Landlock domains belong to the thread that creates them: keep main on one OS thread from start to execve.
func init() { runtime.LockOSThread() }

func fail(format string, a ...any) {
	fmt.Fprintf(os.Stderr, "mycel-sandbox: "+format+"\n", a...)
	os.Exit(ExitFailed)
}

type multi []string

func (m *multi) String() string     { return strings.Join(*m, ",") }
func (m *multi) Set(v string) error { *m = append(*m, v); return nil }

func main() {
	if len(os.Args) < 2 {
		fail("usage: mycel-sandbox exec|cgexec|forward|port-forward|port-bridge|probe ...")
	}
	switch os.Args[1] {
	case "exec":
		cmdExec(os.Args[2:])
	case "cgexec":
		cmdCgexec(os.Args[2:])
	case "forward":
		cmdForward(os.Args[2:])
	case "port-forward":
		cmdPortForward(os.Args[2:])
	case "port-forward-inner":
		cmdPortForwardInner(os.Args[2:])
	case "port-bridge":
		cmdPortBridge(os.Args[2:])
	case "port-bridge-inner":
		cmdPortBridgeInner(os.Args[2:])
	case "probe":
		cmdProbe()
	default:
		fail("unknown command %q (exec, cgexec, forward, port-forward, port-bridge, probe)", os.Args[1])
	}
}

// splitDashDash separates the helper's flags from the program: "--" is required, so nothing of the engine's
// arguments can ever be read as a helper flag.
func splitDashDash(args []string) (flags, prog []string) {
	for i, a := range args {
		if a == "--" {
			return args[:i], args[i+1:]
		}
	}
	fail("missing -- before the program")
	return nil, nil
}

func parse(fs *flag.FlagSet, args []string) []string {
	fs.SetOutput(io.Discard)
	flags, prog := splitDashDash(args)
	if err := fs.Parse(flags); err != nil {
		fail("%s: %v", fs.Name(), err)
	}
	if fs.NArg() != 0 {
		fail("%s: unexpected argument %q before --", fs.Name(), fs.Arg(0))
	}
	if len(prog) == 0 || !filepath.IsAbs(prog[0]) {
		fail("%s: the program must be an absolute path", fs.Name())
	}
	return prog
}

func cmdExec(args []string) {
	fs := flag.NewFlagSet("exec", flag.ContinueOnError)
	mode := fs.String("landlock", string(landlock.Required), "off | best-effort | required | required-scoped")
	var allow multi
	fs.Var(&allow, "exec-allow", "folder or file the engine may execute (repeatable)")
	allowListen := fs.Bool("allow-listen", false, "do not refuse listen() (spike S4 fallback)")
	netProxy := fs.Int("net-proxy", 0, "own network namespace; forward 127.0.0.1:PORT to the host's model proxy")
	prog := parse(fs, args)
	if *netProxy < 0 || *netProxy > 65535 {
		fail("--net-proxy takes a port (1-65535)")
	}
	m, err := landlock.ParseMode(*mode)
	if err != nil {
		fail("%v", err)
	}
	if err := unix.Prctl(unix.PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0); err != nil {
		fail("no_new_privs: %v", err)
	}
	if m != landlock.BestEffort && m != landlock.Off {
		for _, p := range allow {
			if _, err := os.Stat(p); err != nil {
				fail("exec-allow %s: %v", p, err)
			}
		}
	}
	var net netSetup
	if *netProxy > 0 {
		net = privateNetStart(*netProxy)
	}
	ll, err := landlock.RestrictExec(m, allow)
	if err != nil {
		fail("landlock: %v", err)
	}
	if *netProxy > 0 {
		privateNetFinish(net, ll.Applied)
	}
	if err := seccomp.Install(*allowListen); err != nil {
		fail("%v", err)
	}
	err = unix.Exec(prog[0], prog, os.Environ())
	fail("exec %s: %v", prog[0], err)
}

// cgroupDir checks a --cgroup value: an absolute, clean path below /sys/fs/cgroup.
func cgroupDir(d string) (string, error) {
	if !filepath.IsAbs(d) || filepath.Clean(d) != d || strings.Contains(d, "/../") || !strings.HasPrefix(d, "/sys/fs/cgroup/") {
		return "", fmt.Errorf("--cgroup must be a clean absolute path below /sys/fs/cgroup, not %q", d)
	}
	return d, nil
}

func cmdCgexec(args []string) {
	fs := flag.NewFlagSet("cgexec", flag.ContinueOnError)
	cg := fs.String("cgroup", "", "cgroup v2 folder to move into (its cgroup.procs)")
	oom := fs.String("oom-score-adj", "", "value for /proc/self/oom_score_adj (-1000..1000)")
	cpu := fs.Int64("rlimit-cpu", 0, "RLIMIT_CPU seconds (0 = unchanged)")
	fsize := fs.Int64("rlimit-fsize", 0, "RLIMIT_FSIZE bytes (0 = unchanged)")
	nofile := fs.Int64("rlimit-nofile", 0, "RLIMIT_NOFILE (0 = unchanged)")
	safeOps := fs.Bool("verify-safe-ops", false, "require effective per-job phase 1A limits")
	prog := parse(fs, args)
	if *cg != "" {
		d, err := cgroupDir(*cg)
		if err != nil {
			fail("%v", err)
		}
		// cgroup.procs moves the whole process (all Go threads); every child is born there
		if err := writeFile(filepath.Join(d, "cgroup.procs"), strconv.Itoa(os.Getpid())); err != nil {
			fail("cgroup %s: %v", d, err)
		}
		if *safeOps {
			for file, want := range map[string]string{"memory.max": "536870912", "memory.swap.max": "0", "pids.max": "64", "cpu.max": "100000 100000", "memory.oom.group": "1"} {
				b, err := os.ReadFile(filepath.Join(d, file))
				if err != nil || strings.TrimSpace(string(b)) != want {
					fail("ineffective safe-ops limit: %s", file)
				}
			}
			b, err := os.ReadFile(filepath.Join(d, "cgroup.procs"))
			if err != nil || !strings.Contains("\n"+string(b), "\n"+strconv.Itoa(os.Getpid())+"\n") {
				fail("safe-ops cgroup membership")
			}
		}
	}
	if *safeOps && (*cg == "" || *cpu != 25 || *fsize != 67108864 || *nofile != 128) {
		fail("safe-ops limits missing")
	}
	if *oom != "" {
		v, err := strconv.Atoi(*oom)
		if err != nil || v < -1000 || v > 1000 {
			fail("--oom-score-adj takes -1000..1000")
		}
		if err := writeFile("/proc/self/oom_score_adj", strconv.Itoa(v)); err != nil {
			fail("oom_score_adj: %v", err)
		}
	}
	for _, l := range []struct {
		name string
		res  int
		v    int64
	}{{"cpu", unix.RLIMIT_CPU, *cpu}, {"fsize", unix.RLIMIT_FSIZE, *fsize}, {"nofile", unix.RLIMIT_NOFILE, *nofile}} {
		if l.v < 0 {
			fail("--rlimit-%s must not be negative", l.name)
		}
		if l.v == 0 {
			continue
		}
		// soft = hard: the converter cannot raise it again
		if err := unix.Setrlimit(l.res, &unix.Rlimit{Cur: uint64(l.v), Max: uint64(l.v)}); err != nil {
			fail("rlimit %s: %v", l.name, err)
		}
	}
	err := unix.Exec(prog[0], prog, os.Environ())
	fail("exec %s: %v", prog[0], err)
}

func writeFile(p, s string) error {
	f, err := os.OpenFile(p, os.O_WRONLY|unix.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	_, werr := f.WriteString(s)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	return werr
}

func cmdProbe() {
	var u unix.Utsname
	_ = unix.Uname(&u)
	b, _ := json.Marshal(map[string]any{
		"landlockAbi": landlock.ABI(),
		"seccomp":     seccomp.Available(),
		"kernel":      unix.ByteSliceToString(u.Release[:]),
	})
	fmt.Println(string(b))
}
