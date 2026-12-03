package main

// The AI engines follow the kit (docs/decisions/20261203-engines-follow-kit.md, plan
// docs/AGENTS/plan/20261202-2333-engine-update-on-app-update.md). Every `mycel-ctl update` installs the engine versions
// root/engines.lock.json pins (root's copy of the kit's lock: app/ is the server account's and is never read for it):
//
//   decide   the record root/engines.json and app/engines/<n>/current against the lock (nothing to do, own file, held)
//   stage    the host's read-only cache, else a download of the lock's https address (allowlisted host), into
//            .install-tmp/update-*/ (root 700); sha256 and size against the lock; Codex unpacked from its archive
//   verify   ELF of this machine's arch; its interpreter (PT_INTERP) noted
//   place    a copy owned by the server account (group: the engine account's), 0750, while still in .install-tmp, then
//            renameat into app/engines/<n>/<sha12>/<n> through held folder fds (O_NOFOLLOW); then `--version` as the
//            engine account in bwrap without network must say the pin
//   switch   at the quiet moment, right before the app's switch (or alone: catch-up): the switch goes to the record
//            first, then each current link is renamed over (the placed file hashed again right before)
//   settle   the update's end: ok, rolled_back (the bootstrap put the links back), aborted (put back here)
//
// A failure before the switch changes nothing: the app update goes on with the engines it has (an engine pin bump
// keeps app N−1 working with pin N and app N with pin N−1: docs/REPOSITORY-RULES.md). Root never runs an engine and
// never follows a link of the server account. The server account owns app/engines already and can put any program
// there for the launcher to run as the engine account; the update gives it nothing it does not have.

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"debug/elf"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

const (
	enginesRecordFile = "engines.json"
	enginesLockFile   = "engines.lock.json"
	codexCatalogFile  = "codex.model_catalog.json"
	// engineMaxSize: no engine program or archive is bigger (Claude Code is about 400 MB)
	engineMaxSize = 2 << 30
)

var (
	sha12Re        = regexp.MustCompile(`^[0-9a-f]{12}$`)
	sha256Re       = regexp.MustCompile(`^[0-9a-f]{64}$`)
	pinVersionRe   = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`)
	memberRe       = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)
	versionInText  = regexp.MustCompile(`[0-9]+\.[0-9]+\.[0-9]+`)
	userInfoRe     = regexp.MustCompile(`(?i)\b([a-z][a-z0-9+.-]*://)[^\s/@"'<>]*@`)
	engineNames    = []string{"claude", "codex"}
	engineCacheDir = "/var/cache/mycel-engines"
	// engineRetryHold: after a failure, the update timer tries the same pin again only after this (an administrator's
	// `sudo mycel-ctl update` tries at once)
	engineRetryHold = 20 * time.Hour
	// engineDownloadURL decides which addresses an engine may come from (tests let their local server through)
	engineDownloadURL = engineURLAllowed
	// engineVersionTimeout: `--version` of a placed engine
	engineVersionTimeout = 20 * time.Second
)

// engineURLAllowed: https on the default port, no user part, and one of the engines' official places: Claude Code's
// downloads.claude.ai, Codex's GitHub releases. Any other host is refused before anything is fetched (the hash in the
// signed lock still decides what is installed; this keeps root from fetching from anywhere a lock could name).
func engineURLAllowed(raw string) error {
	x, err := url.Parse(raw)
	if err != nil || x.User != nil || x.Scheme != "https" || x.Port() != "" || x.RawQuery != "" || x.Fragment != "" {
		return fmt.Errorf("engine address refused (https on an official host only)")
	}
	p := path.Clean(x.EscapedPath())
	switch strings.ToLower(x.Hostname()) {
	case "downloads.claude.ai":
		if strings.HasPrefix(p, "/claude-code-releases/") {
			return nil
		}
	case "github.com":
		if strings.HasPrefix(p, "/openai/codex/releases/") {
			return nil
		}
	}
	return fmt.Errorf("engine address refused: %s is not an official engine host", x.Hostname())
}

// scrubReason: a reason that goes to a record, the journal or the app: no URL queries, no user:password@ of an
// address (a proxy's), at most 200 characters.
func scrubReason(s string) string {
	s = userInfoRe.ReplaceAllString(withoutURLQueries(s), "$1")
	s = strings.ReplaceAll(strings.ReplaceAll(s, "\n", " "), "\r", " ")
	if len(s) > 200 {
		s = s[:196] + "..."
	}
	return s
}

// ---------- the lock (root/engines.lock.json) ----------

type lockFile struct {
	Version string
	URL     string
	Sha256  string
	Size    int64
	Member  string // codex: the program's name in the archive
}

// readEngineLock reads one lock file's entries for linux-<arch>. A missing file is (nil, nil): a root from before this
// (the update then leaves the engines as they are, silently).
func readEngineLock(p, arch string) (map[string]lockFile, error) {
	b, err := readRootFile(p, 64<<10)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return parseEngineLock(b, arch)
}

func parseEngineLock(b []byte, arch string) (map[string]lockFile, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return nil, fmt.Errorf("engines.lock.json unreadable")
	}
	out := map[string]lockFile{}
	for _, n := range engineNames {
		e, ok := raw[n]
		if !ok {
			continue
		}
		var ent map[string]json.RawMessage
		if json.Unmarshal(e, &ent) != nil {
			return nil, fmt.Errorf("engines.lock.json: %s unreadable", n)
		}
		var v string
		_ = json.Unmarshal(ent["version"], &v)
		a, ok := ent["linux-"+arch]
		if !ok {
			continue // no entry for this arch: nothing to install
		}
		var f struct {
			URL    string `json:"url"`
			Sha256 string `json:"sha256"`
			Size   int64  `json:"size"`
			Member string `json:"member"`
		}
		if json.Unmarshal(a, &f) != nil {
			return nil, fmt.Errorf("engines.lock.json: %s linux-%s unreadable", n, arch)
		}
		if !pinVersionRe.MatchString(v) || !sha256Re.MatchString(f.Sha256) || f.Size <= 0 || f.Size > engineMaxSize || (n == "codex" && !memberRe.MatchString(f.Member)) {
			return nil, fmt.Errorf("engines.lock.json: %s linux-%s is not a valid entry", n, arch)
		}
		out[n] = lockFile{Version: v, URL: f.URL, Sha256: f.Sha256, Size: f.Size, Member: f.Member}
	}
	return out, nil
}

// ---------- the record (root/engines.json, root's 0644; the bootstrap and the app read it) ----------

type engineEntry struct {
	Version    string `json:"version"`
	Sha12      string `json:"sha12"`
	LockSha256 string `json:"lockSha256,omitempty"`
	// Source: lock (installed from the pin; it follows the kit) or file (install-linux.sh --engine X=FILE: the person's
	// own build, left alone on a self-install)
	Source string `json:"source"`
}

type switchStep struct {
	From        string `json:"from"`
	FromVersion string `json:"fromVersion,omitempty"`
	To          string `json:"to"`
	ToVersion   string `json:"toVersion"`
	LockSha256  string `json:"lockSha256"`
}

type engineSwitch struct {
	// App: the version the switch belongs to (the app update's, or the running one for a catch-up)
	App     string                `json:"app"`
	At      string                `json:"at"`
	Engines map[string]switchStep `json:"engines"`
	// Done: settled (Result ok, rolled_back or aborted); false while the links point to `to` and the app has not settled
	Done   bool   `json:"done"`
	Result string `json:"result,omitempty"`
	// CatchUp: made without an app switch; settled only after the launcher's engine check started the engines
	CatchUp bool `json:"catchUp,omitempty"`
}

type engineFailure struct {
	At         string `json:"at"`
	App        string `json:"app,omitempty"`
	Version    string `json:"version"`
	LockSha256 string `json:"lockSha256"`
	Step       string `json:"step"`
	Reason     string `json:"reason"`
	Until      string `json:"until"`
}

type enginesRecord struct {
	Format  int                      `json:"format"`
	Engines map[string]engineEntry   `json:"engines"`
	Switch  *engineSwitch            `json:"switch,omitempty"`
	Failed  map[string]engineFailure `json:"failed,omitempty"`
}

func readEnginesRecord(e *env) *enginesRecord {
	r := &enginesRecord{Format: 1, Engines: map[string]engineEntry{}}
	b, err := readRootFile(e.root(enginesRecordFile), 64<<10)
	if err != nil {
		return r
	}
	var x enginesRecord
	if json.Unmarshal(b, &x) != nil || x.Format != 1 {
		return r
	}
	if x.Engines == nil {
		x.Engines = map[string]engineEntry{}
	}
	return &x
}

func writeEnginesRecord(e *env, r *enginesRecord) error {
	r.Format = 1
	if len(r.Failed) == 0 {
		r.Failed = nil
	}
	b, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}
	return writeRootFile(e.root(enginesRecordFile), append(b, '\n'), 0o644)
}

// ---------- the update result ----------

// EngineStep is one engine's line of a run (UpdateResult.engines, root/update-last.json engines, the journal).
type EngineStep struct {
	Engine string `json:"engine"`
	From   string `json:"from,omitempty"`
	To     string `json:"to,omitempty"`
	// Step: decide, download, verify, version, place, switch, check, rolled_back
	Step string `json:"step"`
	// Result: none (nothing to do), skipped, ready (placed, not switched yet), switched, ok, failed, rolled_back
	Result string `json:"result"`
	// Source: lock (followed the pin), cache, download, file (the person's own build)
	Source string `json:"source,omitempty"`
	Reason string `json:"reason,omitempty"`
}

// engineSay writes one journal line (stderr: stdout is the result, also as --json) and keeps the step in the result.
func (u *updater) engineSay(s EngineStep) {
	s.Reason = scrubReason(s.Reason)
	found := false
	for i := range u.res.Engines {
		if u.res.Engines[i].Engine == s.Engine {
			u.res.Engines[i], found = s, true
		}
	}
	if !found {
		u.res.Engines = append(u.res.Engines, s)
	}
	line := fmt.Sprintf("engine %s: %s -> %s: %s %s", s.Engine, orNone(s.From), orNone(s.To), s.Step, s.Result)
	if s.Source != "" {
		line += " (" + s.Source + ")"
	}
	if s.Reason != "" {
		line += ": " + s.Reason
	}
	fmt.Fprintln(u.e.stderr, line)
}

// ---------- held folders ----------

const heldDirFlags = unix.O_RDONLY | unix.O_DIRECTORY | unix.O_NOFOLLOW | unix.O_CLOEXEC | unix.O_NONBLOCK

// engineDir is app/engines/<n> held open (and app/engines), each a folder of the server account and not a link.
type engineDir struct {
	engines, fd int
	name        string
	srv         account
	group       int
}

func (d *engineDir) close() {
	if d.fd >= 0 {
		unix.Close(d.fd)
	}
	if d.engines >= 0 {
		unix.Close(d.engines)
	}
}

// openHeldDir opens name below dirfd without following a link and checks it is a folder owned by uid.
func openHeldDir(dirfd int, name string, uid int) (int, error) {
	fd, err := unix.Openat(dirfd, name, heldDirFlags, 0)
	if err != nil {
		return -1, fmt.Errorf("%s: %v", name, err)
	}
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil || st.Mode&unix.S_IFMT != unix.S_IFDIR || int(st.Uid) != uid {
		unix.Close(fd)
		return -1, fmt.Errorf("%s is not a folder of the server account", name)
	}
	return fd, nil
}

// engineGroupOf: the group engine files get (the engine account's own group; tests: their own group, so they also
// run as a user that may not chown to another group)
var engineGroupOf = func(agentUser string) (int, error) {
	a, err := lookupAccount(agentUser)
	return a.gid, err
}

// openEngineDir: base (root's) → app → engines → <n>, no link followed; <n> is made (750) when missing.
func (u *updater) openEngineDir(n string) (*engineDir, error) {
	srv, err := lookupAccount(u.in.ServerUser)
	if err != nil {
		return nil, err
	}
	gid, err := engineGroupOf(u.in.AgentUser)
	if err != nil {
		return nil, err
	}
	agt := account{uid: -1, gid: gid}
	base, err := unix.Open(u.e.base, heldDirFlags, 0)
	if err != nil {
		return nil, err
	}
	defer unix.Close(base)
	app, err := openHeldDir(base, "app", srv.uid)
	if err != nil {
		return nil, err
	}
	defer unix.Close(app)
	d := &engineDir{engines: -1, fd: -1, name: n, srv: srv, group: agt.gid}
	if d.engines, err = openHeldDir(app, "engines", srv.uid); err != nil {
		return nil, err
	}
	if err := unix.Mkdirat(d.engines, n, 0o750); err == nil {
		if err := unix.Fchownat(d.engines, n, srv.uid, agt.gid, unix.AT_SYMLINK_NOFOLLOW); err != nil {
			d.close()
			return nil, err
		}
	} else if !errors.Is(err, unix.EEXIST) {
		d.close()
		return nil, err
	}
	if d.fd, err = openHeldDir(d.engines, n, srv.uid); err != nil {
		d.close()
		return nil, err
	}
	return d, nil
}

// current: the sha12 app/engines/<n>/current names ("" when it names none)
func (d *engineDir) current() string {
	buf := make([]byte, 64)
	k, err := unix.Readlinkat(d.fd, "current", buf)
	if err != nil || k <= 0 {
		return ""
	}
	t := string(buf[:k])
	if !sha12Re.MatchString(t) {
		return ""
	}
	return t
}

// openProgram opens <sha12>/<n> below the held folder (no link followed at either step) and checks it is a regular
// file. The caller closes it.
func (d *engineDir) openProgram(sha12 string) (*os.File, error) {
	if !sha12Re.MatchString(sha12) {
		return nil, fmt.Errorf("not an engine folder name")
	}
	sub, err := unix.Openat(d.fd, sha12, heldDirFlags, 0)
	if err != nil {
		return nil, err
	}
	defer unix.Close(sub)
	fd, err := unix.Openat(sub, d.name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	f := os.NewFile(uintptr(fd), d.name)
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		f.Close()
		return nil, fmt.Errorf("%s/%s is not a regular file", sha12, d.name)
	}
	return f, nil
}

// programSum: the sha256 of <sha12>/<n> as it is now ("" when it cannot be read as a regular file)
func (d *engineDir) programSum(sha12 string) string {
	f, err := d.openProgram(sha12)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(f, engineMaxSize+1)); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

// flip points current at sha12: a new link .current-install (the server account's, AT_SYMLINK_NOFOLLOW), renamed
// over current, the folder synced. current is never missing, not even for a moment.
func (d *engineDir) flip(sha12 string) error {
	if !sha12Re.MatchString(sha12) {
		return fmt.Errorf("not an engine folder name")
	}
	_ = unix.Unlinkat(d.fd, ".current-install", 0)
	if err := unix.Symlinkat(sha12, d.fd, ".current-install"); err != nil {
		return err
	}
	if err := unix.Fchownat(d.fd, ".current-install", d.srv.uid, d.group, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		_ = unix.Unlinkat(d.fd, ".current-install", 0)
		return err
	}
	if err := unix.Renameat(d.fd, ".current-install", d.fd, "current"); err != nil {
		_ = unix.Unlinkat(d.fd, ".current-install", 0)
		return err
	}
	_ = unix.Fsync(d.fd)
	return nil
}

// ---------- one engine's work ----------

type engineWork struct {
	name   string
	lock   lockFile
	from   string // sha12 current names
	fromV  string // its version (the record's)
	staged string // the verified program in the run's work folder
	sum    string // its sha256
	sha12  string
	interp string
	source string // cache or download
	placed bool
	// catalog: the Codex model catalog placed with it (kept for a placement again before the switch)
	catalog string
}

func (w *engineWork) step(step, result, reason string) EngineStep {
	return EngineStep{Engine: w.name, From: w.fromV, To: w.lock.Version, Step: step, Result: result, Source: w.source, Reason: reason}
}

// enginesBehind: an engine of install.json whose record or current link is not the root lock's (no download, no
// hashing). Only when the app runs the root files' version (catch-up never undoes a roll-back of the app) and the lock
// is there.
func (u *updater) enginesBehind() bool {
	if !u.catchUpAllowed() {
		return false
	}
	lock, err := readEngineLock(u.e.root(enginesLockFile), u.arch)
	if err != nil || len(lock) == 0 {
		return false
	}
	rec := readEnginesRecord(u.e)
	for _, n := range u.in.Engines {
		l, ok := lock[n]
		if !ok {
			continue
		}
		ent, has := rec.Engines[n]
		if has && ent.Source == "file" && !u.in.Hosted {
			continue
		}
		if f, held := rec.Failed[n]; held && f.LockSha256 == l.Sha256 && u.scheduled && u.e.now().Before(parseTime(f.Until)) {
			continue
		}
		// read only: a look must not make or change a folder (openEngineDir makes a missing <n>)
		cur, _ := os.Readlink(filepath.Join(u.e.base, "app", "engines", n, "current"))
		if !has || ent.LockSha256 != l.Sha256 || ent.Sha12 != cur {
			return true
		}
	}
	return false
}

// catchUpAllowed: the app runs the root files' version or a newer one (app-only releases after it keep its pins: a pin
// change is a root release). An app older than the root files is a roll-back of the app: catching up would undo it.
func (u *updater) catchUpAllowed() bool {
	cur, root := currentVersion(u.e.base), rootVersion(u.e)
	// a version the bootstrap has not kept or rolled back yet: its outcome decides where the engines belong
	return cur != "" && root != "" && compareVersions(cur, root) >= 0 && u.stillPendingAny() == ""
}

func parseTime(s string) time.Time {
	t, _ := time.Parse(time.RFC3339, s)
	return t
}

// enginesPrepare decides, stages, verifies and places the engines of the lock (lockPath: root's, or the verified
// bundle's root/ copy of the release that is about to replace it; catalog the same). Every engine that is placed and
// says the pin is in u.ready for the switch. Failures are steps (and the record's failed), never the run's error.
func (u *updater) enginesPrepare(lockPath, catalogPath string) {
	u.ready = nil
	lock, err := readEngineLock(lockPath, u.arch)
	if err != nil {
		for _, n := range u.in.Engines {
			u.engineSay(EngineStep{Engine: n, Step: "decide", Result: "failed", Reason: err.Error()})
		}
		return
	}
	if lock == nil {
		return // a root from before engine updates: silently nothing (docs: needs_root)
	}
	// kept downloads of engines this install no longer has, or of another pin, go (keptDownload keeps only the current)
	for _, n := range engineNames {
		sum := ""
		if l, ok := lock[n]; ok && slices.Contains(u.in.Engines, n) {
			sum = l.Sha256
		}
		u.dropKept(n, sum)
	}
	rec := readEnginesRecord(u.e)
	// adoption compares with the lock root has now (the one the installed engines came from), and with the new one
	rootLock, _ := readEngineLock(u.e.root(enginesLockFile), u.arch)
	changed := false
	for _, n := range u.in.Engines {
		if !engineRe.MatchString(n) {
			continue
		}
		l, ok := lock[n]
		if !ok {
			u.engineSay(EngineStep{Engine: n, Step: "decide", Result: "skipped", Reason: "the lock has no linux-" + u.arch + " entry"})
			continue
		}
		d, err := u.openEngineDir(n)
		if err != nil {
			u.engineFail(rec, &engineWork{name: n, lock: l}, "decide", err)
			changed = true
			continue
		}
		w := &engineWork{name: n, lock: l, from: d.current()}
		ent, has := rec.Engines[n]
		if !has && w.from != "" {
			// an install from before the record: the pinned program when its sha256 is the lock's (Claude Code; a Codex
			// lock names its archive, so a self-installed Codex counts as the person's own until install-linux.sh writes
			// the record), always on a hosted server (its engines only ever come from the lock)
			ent = engineEntry{Sha12: w.from, Source: "file"}
			sum := d.programSum(w.from)
			for _, cand := range []lockFile{rootLock[n], l} {
				if cand.Sha256 != "" && sum == cand.Sha256 {
					ent.Source, ent.LockSha256, ent.Version = "lock", cand.Sha256, cand.Version
					break
				}
			}
			if u.in.Hosted {
				ent.Source = "lock"
			}
			rec.Engines[n], has, changed = ent, true, true
		}
		if has && ent.Sha12 == w.from {
			w.fromV = ent.Version
		}
		switch {
		case has && ent.Source == "file" && !u.in.Hosted:
			u.engineSay(EngineStep{Engine: n, From: w.fromV, To: l.Version, Step: "decide", Result: "skipped", Source: "file",
				Reason: "installed from your own file; `install-linux.sh update --engine " + n + "` follows the pin"})
			d.close()
			continue
		case has && ent.LockSha256 == l.Sha256 && ent.Sha12 == w.from && w.from != "":
			u.dropKept(n, "") // installed: a kept download of it is no longer needed
			u.engineSay(w.step("decide", "none", ""))
			d.close()
			continue
		}
		if f, held := rec.Failed[n]; held && f.LockSha256 == l.Sha256 && u.scheduled && u.e.now().Before(parseTime(f.Until)) {
			u.engineSay(w.step("decide", "skipped", "failed at "+f.Step+" "+f.At+"; the update timer tries again after "+f.Until+" (sudo mycel-ctl update tries now)"))
			d.close()
			continue
		}
		if err := u.stageEngine(w); err != nil {
			u.engineFail(rec, w, stepOf(err, "download"), err)
			changed = true
			d.close()
			continue
		}
		if w.sha12 == w.from {
			// the pinned program is the one installed (a pin of the same build): only the record changes
			rec.Engines[n] = engineEntry{Version: l.Version, Sha12: w.sha12, LockSha256: l.Sha256, Source: "lock"}
			delete(rec.Failed, n)
			changed = true
			u.dropKept(n, "")
			u.engineSay(w.step("decide", "none", "already installed"))
			d.close()
			continue
		}
		if err := u.placeEngine(d, w, catalogPath); err != nil {
			u.engineFail(rec, w, stepOf(err, "place"), err)
			changed = true
			d.close()
			continue
		}
		d.close()
		got, err := u.engineVersion(u.programPath(n, w.sha12))
		if err == nil && got != l.Version {
			err = stepError{"version", fmt.Errorf("--version says %s, the kit pins %s", orNone(got), l.Version)}
		}
		if err != nil {
			u.engineFail(rec, w, stepOf(err, "version"), err)
			changed = true
			continue
		}
		u.ready = append(u.ready, w)
		u.engineSay(w.step("version", "ready", "sha256 ok, size ok, ELF "+u.arch+", --version "+got))
	}
	if changed {
		_ = writeEnginesRecord(u.e, rec)
	}
}

// stepError names the step a failure happened at (download, verify, place, version, ...).
type stepError struct {
	step string
	err  error
}

func (s stepError) Error() string { return s.err.Error() }

func stepOf(err error, def string) string {
	var s stepError
	if errors.As(err, &s) {
		return s.step
	}
	return def
}

// engineFail records a failure: the step line, and root/engines.json failed (the retry hold and the app's warning).
func (u *updater) engineFail(rec *enginesRecord, w *engineWork, step string, err error) {
	reason := scrubReason(err.Error())
	u.engineSay(w.step(step, "failed", reason))
	if rec.Failed == nil {
		rec.Failed = map[string]engineFailure{}
	}
	now := u.e.now().UTC()
	rec.Failed[w.name] = engineFailure{At: now.Format(time.RFC3339), App: u.res.To, Version: w.lock.Version, LockSha256: w.lock.Sha256,
		Step: step, Reason: reason, Until: now.Add(engineRetryHold).Format(time.RFC3339)}
}

func (u *updater) programPath(n, sha12 string) string {
	return filepath.Join(u.e.base, "app", "engines", n, sha12, n)
}

// stageEngine brings the pinned program into the run's work folder: from the host's cache when it holds the lock's
// download (<cache>/<n>/<lockSha12>/<the URL's file name>), else downloaded; sha256 and size against the lock; Codex
// unpacked from its archive; ELF of this arch.
func (u *updater) stageEngine(w *engineWork) error {
	l := w.lock
	if err := engineDownloadURL(l.URL); err != nil {
		return stepError{"download", err}
	}
	if free, err := freeBytes(u.e.base); err == nil {
		need := uint64(3*l.Size) + spaceMargin // the download, the program (Codex unpacked), the placed copy
		if w.name == "codex" {
			need += uint64(4 * l.Size)
		}
		// a kept download of this pin is on the disk already (it is linked, not copied): it needs no new space
		if st, err := os.Lstat(filepath.Join(keptDir(u.e), w.name+"-"+l.Sha256)); err == nil && st.Mode().IsRegular() && st.Size() == l.Size {
			need -= uint64(l.Size)
		}
		if free < need {
			return stepError{"download", fmt.Errorf("not enough free space for the engine: it needs about %s, %s is free", gib(need), gib(free))}
		}
	}
	dl := filepath.Join(u.work, "engine-"+w.name+".download")
	name := path.Base(mustURLPath(l.URL))
	cached := filepath.Join(engineCacheDir, w.name, l.Sha256[:12], name)
	w.source = "download"
	kept := u.keptDownload(w.name, l.Sha256)
	if err := copyVerified(cached, dl, l.Sha256, l.Size); err == nil {
		w.source = "cache"
	} else if _ = os.Remove(dl); kept != "" && os.Link(kept, dl) == nil && verifyFile(dl, l.Sha256, l.Size) == nil {
		// an earlier run downloaded it and did not switch (no quiet moment, the app deferred): not fetched again
		w.source = "kept"
	} else {
		_ = os.Remove(dl)
		if err := downloadVerified(l.URL, dl, l.Sha256, l.Size); err != nil {
			return err
		}
		if kept != "" {
			_ = os.Remove(kept)
			_ = os.Link(dl, kept) // the same file: no extra space while this run has it
		}
	}
	w.staged = filepath.Join(u.work, "engine-"+w.name)
	if w.name == "codex" {
		if err := untarMember(dl, l.Member, w.staged); err != nil {
			return stepError{"verify", err}
		}
		_ = os.Remove(dl)
	} else if err := os.Rename(dl, w.staged); err != nil {
		return stepError{"download", err}
	}
	interp, err := elfCheck(w.staged, u.arch)
	if err != nil {
		return stepError{"verify", err}
	}
	w.interp = interp
	sum, _, err := hashPath(w.staged)
	if err != nil {
		return stepError{"verify", err}
	}
	w.sum, w.sha12 = sum, sum[:12]
	return nil
}

// keptDownload: where a verified engine download stays between runs until its switch (.install-tmp/engine-downloads,
// root 700; workDir leaves it). Only the lock's current downloads are kept. "" when the folder cannot be made.
func keptDir(e *env) string { return filepath.Join(e.base, ".install-tmp", "engine-downloads") }

// dropKept removes the kept downloads of engine n other than the one of pin sum ("" = all of them).
func (u *updater) dropKept(n, sum string) {
	ents, err := os.ReadDir(keptDir(u.e))
	if err != nil {
		return
	}
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), n+"-") && (sum == "" || e.Name() != n+"-"+sum) {
			_ = os.Remove(filepath.Join(keptDir(u.e), e.Name()))
		}
	}
}

func (u *updater) keptDownload(n, sum string) string {
	dir := keptDir(u.e)
	if err := os.Mkdir(dir, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return ""
	}
	var st syscall.Stat_t
	if syscall.Lstat(dir, &st) != nil || st.Mode&syscall.S_IFMT != syscall.S_IFDIR || int(st.Uid) != rootUID || st.Mode&0o077 != 0 {
		return ""
	}
	if ents, err := os.ReadDir(dir); err == nil {
		for _, e := range ents {
			if strings.HasPrefix(e.Name(), n+"-") && e.Name() != n+"-"+sum {
				_ = os.Remove(filepath.Join(dir, e.Name())) // another pin's
			}
		}
	}
	return filepath.Join(dir, n+"-"+sum)
}

// verifyFile: a regular file (no link) of size bytes whose sha256 is sum
func verifyFile(p, sum string, size int64) error {
	got, n, err := hashPath(p)
	if err != nil || n != size || got != sum {
		return fmt.Errorf("not the lock's file")
	}
	return nil
}

func mustURLPath(raw string) string {
	x, err := url.Parse(raw)
	if err != nil {
		return "engine"
	}
	return x.Path
}

func freeBytes(p string) (uint64, error) {
	_, free, _, err := diskUsage(p)
	return free, err
}

func hashPath(p string) (string, int64, error) {
	f, err := os.OpenFile(p, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(f, engineMaxSize+1))
	return hex.EncodeToString(h.Sum(nil)), n, err
}

// copyVerified copies a regular file (not a link) to out (new, O_EXCL) and checks sha256 and size on the way.
func copyVerified(src, out, sum string, size int64) error {
	in, err := os.OpenFile(src, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return err
	}
	defer in.Close()
	if st, err := in.Stat(); err != nil || !st.Mode().IsRegular() || st.Size() != size {
		return fmt.Errorf("not the lock's file")
	}
	return writeVerified(in, out, sum, size)
}

func writeVerified(r io.Reader, out, sum string, size int64) error {
	f, err := os.OpenFile(out, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return err
	}
	h := sha256.New()
	n, cerr := io.Copy(io.MultiWriter(f, h), io.LimitReader(r, size+1))
	if err := f.Close(); cerr == nil {
		cerr = err
	}
	if cerr != nil {
		os.Remove(out)
		return cerr
	}
	if n != size {
		os.Remove(out)
		return stepError{"verify", fmt.Errorf("size does not match the lock")}
	}
	if hex.EncodeToString(h.Sum(nil)) != sum {
		os.Remove(out)
		return stepError{"verify", fmt.Errorf("sha256 does not match the lock")}
	}
	return nil
}

// downloadVerified fetches an engine (redirects https only, or this machine's http for tests) into out.
func downloadVerified(raw, out, sum string, size int64) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	req, err := httpNewRequest(ctx, raw)
	if err != nil {
		return stepError{"download", err}
	}
	r, err := engineHTTP.Do(req)
	if err != nil {
		return stepError{"download", fmt.Errorf("download failed: %v", netReason(err))}
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return stepError{"download", fmt.Errorf("download: HTTP %d", r.StatusCode)}
	}
	return writeVerified(r.Body, out, sum, size)
}

// netReason: a download error in fixed words where it can be (the URL and a proxy address stay out of it)
func netReason(err error) string {
	var ue *url.Error
	if errors.As(err, &ue) {
		err = ue.Err
	}
	var ne net.Error
	switch {
	case errors.As(err, &ne) && ne.Timeout():
		return "timed out"
	case errors.Is(err, context.DeadlineExceeded):
		return "timed out"
	}
	return scrubReason(err.Error())
}

// untarMember unpacks only member (a plain name, a regular file, at most engineMaxSize) of a .tar.gz into out.
func untarMember(archive, member, out string) error {
	if !memberRe.MatchString(member) {
		return fmt.Errorf("bad member name")
	}
	f, err := os.OpenFile(archive, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return fmt.Errorf("the archive is not gzip")
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return fmt.Errorf("%s is not in the archive", member)
		}
		if err != nil {
			return fmt.Errorf("the archive is unreadable")
		}
		name := strings.TrimPrefix(h.Name, "./")
		if name != member {
			continue
		}
		if h.Typeflag != tar.TypeReg || h.Size <= 0 || h.Size > engineMaxSize {
			return fmt.Errorf("%s in the archive is not a regular file", member)
		}
		o, err := os.OpenFile(out, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, 0o600)
		if err != nil {
			return err
		}
		n, cerr := io.Copy(o, io.LimitReader(tr, h.Size+1))
		if err := o.Close(); cerr == nil {
			cerr = err
		}
		if cerr == nil && n != h.Size {
			cerr = fmt.Errorf("%s is cut short", member)
		}
		if cerr != nil {
			os.Remove(out)
		}
		return cerr
	}
}

// elfCheck: a 64-bit little-endian ELF executable of this machine's arch; its interpreter ("" = static).
func elfCheck(p, arch string) (string, error) {
	f, err := elf.Open(p)
	if err != nil {
		return "", fmt.Errorf("not an ELF program")
	}
	defer f.Close()
	want := map[string]elf.Machine{"amd64": elf.EM_X86_64, "arm64": elf.EM_AARCH64}[arch]
	if f.Class != elf.ELFCLASS64 || f.Data != elf.ELFDATA2LSB || f.Machine != want || (f.Type != elf.ET_EXEC && f.Type != elf.ET_DYN) {
		return "", fmt.Errorf("not a Linux %s program", arch)
	}
	for _, p := range f.Progs {
		if p.Type == elf.PT_INTERP {
			b := make([]byte, min(p.Filesz, 4096))
			if _, err := p.ReadAt(b, 0); err != nil {
				return "", fmt.Errorf("unreadable interpreter")
			}
			return string(bytes.TrimRight(b, "\x00")), nil
		}
	}
	return "", nil
}

// elfInterp of an open file ("" = static or unreadable)
func elfInterpOf(f *os.File) string {
	ef, err := elf.NewFile(f)
	if err != nil {
		return ""
	}
	for _, p := range ef.Progs {
		if p.Type == elf.PT_INTERP {
			b := make([]byte, min(p.Filesz, 4096))
			if _, err := p.ReadAt(b, 0); err == nil {
				return string(bytes.TrimRight(b, "\x00"))
			}
		}
	}
	return ""
}

// placeEngine copies the verified program to a new file in the work folder (hashed again on the way), gives it to the
// server account (group: the engine account's) with 0750 while it is still in root's folder, and renames it into
// app/engines/<n>/<sha12>/<n> through the held folder. A <sha12>/<n> that is there already and has the sum stays.
// Codex also gets model_catalog.json (640) from root's catalog.
func (u *updater) placeEngine(d *engineDir, w *engineWork, catalogPath string) error {
	if err := unix.Mkdirat(d.fd, w.sha12, 0o750); err == nil {
		if err := unix.Fchownat(d.fd, w.sha12, d.srv.uid, d.group, unix.AT_SYMLINK_NOFOLLOW); err != nil {
			return stepError{"place", err}
		}
	} else if !errors.Is(err, unix.EEXIST) {
		return stepError{"place", err}
	}
	sub, err := openHeldDir(d.fd, w.sha12, d.srv.uid)
	if err != nil {
		return stepError{"place", err}
	}
	defer unix.Close(sub)
	if d.programSum(w.sha12) != w.sum {
		if err := u.putFile(sub, w.staged, w.name, w.sum, 0o750, d); err != nil {
			return stepError{"place", err}
		}
	}
	if catalogPath == "" {
		catalogPath = w.catalog
	}
	w.catalog = catalogPath
	if w.name == "codex" && catalogPath != "" {
		if b, err := readRootFile(catalogPath, 4<<20); err == nil {
			tmp := filepath.Join(u.work, "codex-catalog")
			_ = os.Remove(tmp)
			if err := os.WriteFile(tmp, b, 0o600); err == nil {
				sum := sha256.Sum256(b)
				err = u.putFile(sub, tmp, "model_catalog.json", hex.EncodeToString(sum[:]), 0o640, d)
				if err != nil {
					return stepError{"place", fmt.Errorf("model catalog: %v", err)}
				}
			}
		}
	}
	_ = unix.Fsync(sub)
	_ = unix.Fsync(d.fd)
	w.placed = true
	return nil
}

// putFile: src (root's verified file) copied to <work>/<name>.place with its sum checked, fchown/fchmod there, then
// renameat into the held folder as name (EXDEV: written there under a temporary name first, then renamed).
func (u *updater) putFile(dirfd int, src, name, sum string, mode uint32, d *engineDir) error {
	place := src + ".place"
	_ = os.Remove(place)
	in, err := os.OpenFile(src, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	st, err := in.Stat()
	if err != nil || !st.Mode().IsRegular() {
		in.Close()
		return fmt.Errorf("the verified copy is not a regular file")
	}
	err = writeVerified(in, place, sum, st.Size())
	in.Close()
	if err != nil {
		return err
	}
	pf, err := os.OpenFile(place, os.O_RDWR|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	err = pf.Sync()
	if err == nil {
		err = unix.Fchown(int(pf.Fd()), d.srv.uid, d.group)
	}
	if err == nil {
		err = unix.Fchmod(int(pf.Fd()), mode)
	}
	pf.Close()
	if err != nil {
		os.Remove(place)
		return err
	}
	if err := unix.Renameat(unix.AT_FDCWD, place, dirfd, name); err == nil {
		return nil
	} else if !errors.Is(err, unix.EXDEV) {
		os.Remove(place)
		return err
	}
	// another file system: written into the held folder under a new name, then renamed
	defer os.Remove(place)
	tmp := "." + name + ".install"
	_ = unix.Unlinkat(dirfd, tmp, 0)
	fd, err := unix.Openat(dirfd, tmp, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return err
	}
	out := os.NewFile(uintptr(fd), tmp)
	src2, err := os.Open(place)
	if err == nil {
		_, err = io.Copy(out, src2)
		src2.Close()
	}
	if err == nil {
		err = out.Sync()
	}
	if err == nil {
		err = unix.Fchown(fd, d.srv.uid, d.group)
	}
	if err == nil {
		err = unix.Fchmod(fd, mode)
	}
	out.Close()
	if err == nil {
		err = unix.Renameat(dirfd, tmp, dirfd, name)
	}
	if err != nil {
		_ = unix.Unlinkat(dirfd, tmp, 0)
	}
	return err
}

// engineVersionAsAgent runs `<path> --version` as the engine account in bwrap with no network and an empty
// environment (install-linux.sh engine_version, the same arguments); only the first x.y.z of its first line is kept,
// never the output itself. Root never runs an engine.
func (u *updater) engineVersionAsAgent(p string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), engineVersionTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, runuserPath, "-u", u.in.AgentUser, "--", "/usr/bin/env", "-i", "PATH=/usr/bin:/bin",
		"bwrap", "--unshare-all", "--die-with-parent", "--new-session",
		"--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/bin", "/bin",
		"--ro-bind", "/etc/ld.so.cache", "/etc/ld.so.cache", "--ro-bind", p, "/engine", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
		"--setenv", "HOME", "/tmp", "--setenv", "TMPDIR", "/tmp", "--setenv", "DISABLE_AUTOUPDATER", "1", "--chdir", "/tmp", "--", "/engine", "--version")
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin"}
	cmd.Dir = "/"
	var out limitedBuffer
	out.b = &bytes.Buffer{}
	out.max = 4096
	cmd.Stdout = &out
	cmd.WaitDelay = 2 * time.Second
	err := cmd.Run()
	line, _, _ := strings.Cut(out.b.String(), "\n")
	v := versionInText.FindString(line)
	if ctx.Err() != nil {
		return "", stepError{"version", fmt.Errorf("--version did not end within %v", engineVersionTimeout)}
	}
	if err != nil {
		return "", stepError{"version", fmt.Errorf("--version as the engine account failed (%s)", exitWords(err))}
	}
	return v, nil
}

// exitWords: how a program ended, in fixed words (never its output)
func exitWords(err error) string {
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return fmt.Sprintf("exit status %d", ee.ExitCode())
	}
	return "could not start"
}

// ---------- switch, settle, reconcile ----------

// enginesSwitch: the quiet moment came (an app update right before its switch, or a catch-up). The switch goes to the
// record first; then each ready engine's placed file is opened again without following a link and hashed (placed
// again from the verified copy when a prune took it or it changed), and current is renamed over. A second launcher
// restart only when an engine's interpreter changed (the launcher reads it once when it starts).
func (u *updater) enginesSwitch(app string, catchUp bool) {
	if len(u.ready) == 0 {
		return
	}
	rec := readEnginesRecord(u.e)
	sw := &engineSwitch{App: app, At: u.e.now().UTC().Format(time.RFC3339), Engines: map[string]switchStep{}, CatchUp: catchUp}
	for _, w := range u.ready {
		sw.Engines[w.name] = switchStep{From: w.from, FromVersion: w.fromV, To: w.sha12, ToVersion: w.lock.Version, LockSha256: w.lock.Sha256}
	}
	rec.Switch = sw
	if err := writeEnginesRecord(u.e, rec); err != nil {
		for _, w := range u.ready {
			u.engineSay(w.step("switch", "failed", "cannot write root/engines.json: "+err.Error()))
		}
		u.ready = nil
		return
	}
	restart := false
	var flipped []*engineWork
	for _, w := range u.ready {
		d, err := u.openEngineDir(w.name)
		if err == nil {
			if d.programSum(w.sha12) != w.sum {
				// gone (the server's prune) or not the file placed: placed again from root's verified copy
				err = u.placeEngine(d, w, "")
				if err == nil && d.programSum(w.sha12) != w.sum {
					err = fmt.Errorf("the placed engine changed before the switch")
				}
			}
			if err == nil {
				old := ""
				if f, e := d.openProgram(w.from); e == nil {
					old = elfInterpOf(f)
					f.Close()
				}
				if err = d.flip(w.sha12); err == nil && old != w.interp {
					restart = true
				}
			}
			d.close()
		}
		if err != nil {
			u.engineSay(w.step("switch", "failed", err.Error()))
			delete(rec.Switch.Engines, w.name)
			continue
		}
		flipped = append(flipped, w)
		u.engineSay(w.step("switch", "switched", ""))
	}
	u.ready = flipped
	if len(rec.Switch.Engines) != len(sw.Engines) || len(flipped) == 0 {
		if len(flipped) == 0 {
			rec.Switch = nil
		}
		_ = writeEnginesRecord(u.e, rec)
	}
	if restart && len(flipped) > 0 {
		u.res.Notes = append(u.res.Notes, "an AI engine's program loader changed: the launcher restarts again")
		if err := u.restartLauncher(); err != nil {
			u.res.Notes = append(u.res.Notes, "the launcher did not restart: "+err.Error())
		}
	}
}

// enginesSettle ends the switch: ok (the record names the new engines), or rolled_back / aborted (put back: by the
// bootstrap with the app, or by putBack here).
func (u *updater) enginesSettle(result, why string, hold bool) {
	rec := readEnginesRecord(u.e)
	if rec.Switch == nil || rec.Switch.Done {
		u.ready = nil
		return
	}
	rec.Switch.Done, rec.Switch.Result = true, result
	for n, s := range rec.Switch.Engines {
		w := u.readyNamed(n, s)
		switch result {
		case "ok":
			rec.Engines[n] = engineEntry{Version: s.ToVersion, Sha12: s.To, LockSha256: s.LockSha256, Source: "lock"}
			delete(rec.Failed, n)
			if sha256Re.MatchString(s.LockSha256) {
				_ = os.Remove(filepath.Join(u.e.base, ".install-tmp", "engine-downloads", n+"-"+s.LockSha256))
			}
			u.engineSay(w.step("switch", "ok", ""))
		default:
			if !hold {
				u.engineSay(w.step("rolled_back", "rolled_back", why))
				continue
			}
			if rec.Failed == nil {
				rec.Failed = map[string]engineFailure{}
			}
			now := u.e.now().UTC()
			rec.Failed[n] = engineFailure{At: now.Format(time.RFC3339), App: rec.Switch.App, Version: s.ToVersion, LockSha256: s.LockSha256,
				Step: "rolled_back", Reason: scrubReason(why), Until: now.Add(engineRetryHold).Format(time.RFC3339)}
			u.engineSay(w.step("rolled_back", "rolled_back", why))
		}
	}
	_ = writeEnginesRecord(u.e, rec)
	u.ready = nil
}

func (u *updater) readyNamed(n string, s switchStep) *engineWork {
	for _, w := range u.ready {
		if w.name == n {
			return w
		}
	}
	return &engineWork{name: n, fromV: s.FromVersion, lock: lockFile{Version: s.ToVersion}}
}

// putBack points every engine of the record's switch at its `from` again (when that is a regular file there).
func (u *updater) putBack(sw *engineSwitch) []string {
	var back []string
	names := make([]string, 0, len(sw.Engines))
	for n := range sw.Engines {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		s := sw.Engines[n]
		if !engineRe.MatchString(n) || !sha12Re.MatchString(s.From) || !sha12Re.MatchString(s.To) {
			continue
		}
		d, err := u.openEngineDir(n)
		if err != nil {
			continue
		}
		if d.current() != s.From {
			if f, err := d.openProgram(s.From); err == nil {
				f.Close()
				if d.flip(s.From) == nil {
					back = append(back, n+" "+orNone(s.FromVersion))
				}
			}
		}
		d.close()
	}
	return back
}

// engineReconcile, at the start of every run: a switch an earlier run left unfinished (killed between the flip and the
// app's end). When the app does not run the switch's version, the links go back to `from` (aborted); when it does,
// the switch stands (ok).
func (u *updater) engineReconcile() {
	rec := readEnginesRecord(u.e)
	sw := rec.Switch
	if sw == nil || sw.Done {
		return
	}
	cur := currentVersion(u.e.base)
	if cur == "" {
		return
	}
	c := compareVersions(cur, sw.App)
	switch {
	case c > 0:
		// the app went on past the switch's version (a later update): its engines stay
		u.enginesSettle("ok", "", true)
	case c < 0 || u.rolledBackFrom(sw.App):
		back := u.putBack(sw)
		why := "an earlier update did not finish; the engines went back"
		if len(back) > 0 {
			why += " (" + strings.Join(back, ", ") + ")"
		}
		u.enginesSettle("aborted", why, false)
	case u.stillPendingAny() != "":
		// the bootstrap has not decided yet
	case sw.CatchUp:
		// a catch-up whose launcher check did not finish: checked now, else back
		u.ready = nil
		u.settleChecked(sw)
	default:
		u.enginesSettle("ok", "", true)
	}
}

// rolledBackFrom: app/state.json's newest history entry is the bootstrap's roll-back away from v
func (u *updater) rolledBackFrom(v string) bool {
	b, err := os.ReadFile(filepath.Join(u.e.base, "app", "state.json"))
	if err != nil {
		return false
	}
	var st struct {
		History []struct {
			From   *string `json:"from"`
			Result string  `json:"result"`
		} `json:"history"`
	}
	if json.Unmarshal(b, &st) != nil || len(st.History) == 0 {
		return false
	}
	h := st.History[len(st.History)-1]
	return h.Result == "rolled_back" && h.From != nil && *h.From == v
}

// stillPendingAny: the version app/state.json has pending ("" none)
func (u *updater) stillPendingAny() string {
	b, err := os.ReadFile(filepath.Join(u.e.base, "app", "state.json"))
	if err != nil {
		return ""
	}
	var st struct {
		Pending *string `json:"pending"`
	}
	if json.Unmarshal(b, &st) != nil || st.Pending == nil {
		return ""
	}
	return *st.Pending
}

// engineCatchUp: the app runs the root files' version (or a newer one) and an engine is behind the root lock (the
// first update with this code ran the older mycel-ctl, an install-linux.sh update without --engine, a retry after a
// failure). Staged and placed while the server runs; switched at a quiet moment; then the launcher's engine check: an
// engine that cannot start, or that the check did not start, goes back at once.
func (u *updater) engineCatchUp() {
	if !u.catchUpAllowed() {
		return
	}
	cur := currentVersion(u.e.base)
	if u.work == "" {
		w, err := u.workDir()
		if err != nil {
			return
		}
		u.work = w
		defer func() { os.RemoveAll(w); u.work = "" }()
	}
	u.enginesPrepare(u.e.root(enginesLockFile), u.e.root(codexCatalogFile))
	if len(u.ready) == 0 {
		return
	}
	if !u.waitForTurns() {
		for _, w := range u.ready {
			u.engineSay(w.step("switch", "skipped", "no quiet moment in the update window; the next check tries again"))
		}
		u.ready = nil
		return
	}
	u.enginesSwitch(cur, true)
	if len(u.ready) == 0 {
		return
	}
	if rec := readEnginesRecord(u.e); rec.Switch != nil && !rec.Switch.Done {
		u.settleChecked(rec.Switch)
	}
}

// settleChecked asks the launcher's engine check for a switch made without an app switch (a catch-up): every engine
// of the switch must have been started by it and passed. One that failed goes back (rolled_back, held); when the
// check did not run them (no answer within engineCheckDial, an older launcher, a machine problem) the engines go back
// without a hold, and the next check tries again.
func (u *updater) settleChecked(sw *engineSwitch) {
	errs, checked, err := u.launcherEngineCheck()
	ran := map[string]bool{}
	for _, n := range checked {
		ran[n] = true
	}
	var bad, unchecked []string
	for n := range sw.Engines {
		switch why, failed := errs[n]; {
		case err == nil && failed:
			bad = append(bad, n+": "+why)
		case err != nil || !ran[n]:
			unchecked = append(unchecked, n)
		}
	}
	sort.Strings(bad)
	sort.Strings(unchecked)
	switch {
	case len(bad) > 0:
		u.putBack(sw)
		u.enginesSettle("rolled_back", "the AI engine could not start in the turn sandbox ("+strings.Join(bad, "; ")+")", true)
	case len(unchecked) > 0:
		why := "the launcher's engine check did not start " + strings.Join(unchecked, ", ")
		if err != nil {
			why += " (" + scrubReason(err.Error()) + ")"
		}
		u.putBack(sw)
		u.enginesSettle("aborted", why+"; the engines went back and the next check tries again", false)
	default:
		u.enginesSettle("ok", "", true)
	}
}

// engineCheckDial: how long the launcher's engine check is asked again while it does not answer (it may be
// restarting; the bootstrap's engineConnectWait)
var engineCheckDial = 30 * time.Second

// launcherCheck asks the launcher (as the server account, like launcherLiveTurns) for its engine check: the engines
// that failed it (fixed words) and those it started.
func (u *updater) launcherCheck() (map[string]string, []string, error) {
	srv, err := lookupAccount(u.in.ServerUser)
	if err != nil {
		return nil, nil, err
	}
	self, _ := os.Executable()
	var out []byte
	for until := time.Now().Add(engineCheckDial); ; {
		cmd := exec.Command(self, "launcher-status-as-server", "--sock", filepath.Join(u.e.base, "run-launcher", "launcher.sock"), "--engine-check")
		cmd.Env = []string{"PATH=/usr/bin:/bin"}
		cmd.Dir = "/"
		cmd.SysProcAttr = &syscall.SysProcAttr{Credential: &syscall.Credential{Uid: uint32(srv.uid), Gid: uint32(srv.gid), Groups: []uint32{}}}
		if out, err = cmd.Output(); err == nil {
			break
		}
		if time.Now().After(until) {
			return nil, nil, fmt.Errorf("no answer (%s)", exitWords(err))
		}
		u.sleep(2 * time.Second)
	}
	return parseEngineCheck(out)
}

func parseEngineCheck(line []byte) (map[string]string, []string, error) {
	var ev struct {
		Ev           string            `json:"ev"`
		Engines      []string          `json:"engines"`
		EngineErrors map[string]string `json:"engineErrors"`
	}
	if json.Unmarshal(bytes.TrimSpace(line), &ev) != nil || ev.Ev != "sandbox-check" {
		return nil, nil, fmt.Errorf("the launcher does not know the engine check")
	}
	out := map[string]string{}
	for n, why := range ev.EngineErrors {
		if engineRe.MatchString(n) {
			out[n] = scrubReason(why)
		}
	}
	var ran []string
	for _, n := range ev.Engines {
		if engineRe.MatchString(n) {
			ran = append(ran, n)
		}
	}
	return out, ran, nil
}

// enginesLine: the status line (`mycel-ctl status`): each engine's version, the pin, and what failed.
func enginesLine(e *env, in *Install, arch string) string {
	lock, _ := readEngineLock(e.root(enginesLockFile), arch)
	rec := readEnginesRecord(e)
	var parts []string
	for _, n := range in.Engines {
		ent, has := rec.Engines[n]
		s := n + " " + orNone(ent.Version)
		if !has {
			s = n + " (no record yet)"
		}
		if ent.Source == "file" {
			s += " (your own file; does not follow the pin)"
		} else if l, ok := lock[n]; ok && (l.Sha256 != ent.LockSha256) {
			s += " (pin " + l.Version
			if f, ok := rec.Failed[n]; ok && f.LockSha256 == l.Sha256 {
				s += ": failed at " + f.Step + " " + f.At + ", retry after " + f.Until
			}
			s += ")"
		}
		parts = append(parts, s)
	}
	if lock == nil {
		parts = append(parts, "root has no engines.lock.json yet: the next root update brings it (needs_root)")
	}
	if rec.Switch != nil && !rec.Switch.Done {
		parts = append(parts, "a switch for "+rec.Switch.App+" has not settled")
	}
	return strings.Join(parts, ", ")
}

// engineHTTP: engine downloads follow redirects over https only (an official release redirects to its storage host;
// the hash in the signed lock decides what is installed); never plain http, not even to this machine
var engineHTTP = &http.Client{
	Timeout:       30 * time.Minute,
	CheckRedirect: engineRedirect,
}

func engineRedirect(req *http.Request, via []*http.Request) error {
	if len(via) > 5 || req.URL.Scheme != "https" || req.URL.User != nil {
		return fmt.Errorf("redirect refused (https only)")
	}
	return nil
}

// runuserPath: util-linux's runuser (root runs no program found through PATH)
var runuserPath = "/usr/sbin/runuser"

func httpNewRequest(ctx context.Context, raw string) (*http.Request, error) {
	return http.NewRequestWithContext(ctx, "GET", raw, nil)
}
